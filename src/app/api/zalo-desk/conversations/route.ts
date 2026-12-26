import { syncDeskAliases } from "@/lib/zalo-desk/alias-sync";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonResponse } from "@/lib/server-timing";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { scheduleDirectorySync } from "@/lib/zalo-desk/directory-sync";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  collapseDuplicateGroupTitles,
  repairPhoneSyncProfiles,
  scheduleDeskAvatarBackfill,
} from "@/lib/zalo-desk/profile";
import { conversationsQuerySchema } from "@/lib/zalo-desk/schemas";
import { ensureLiveApi } from "@/lib/zalo-desk/conversation-live";
import { deskPhoneDigits } from "@/lib/zalo-desk/phone-query";
import { getLiveApi, hasRejectedSession } from "@/lib/zalo-desk/session-manager";
import { toConversationDto } from "@/lib/zalo-desk/store";
import { fetchPinnedThreadIdSet } from "@/lib/zalo-desk/thread-prefs";
import {
  deskPhonesByThreadId,
  findDeskConversationsByPhone,
} from "@/lib/zalo-desk/phone-search";
import type { API } from "zca-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Live pin flags must not hold the list. Past this, rows return with pinned false. */
const PIN_WAIT_MS = 400;

function pinsWithinBudget(api: API): Promise<Set<string> | "timeout"> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve("timeout");
    }, PIN_WAIT_MS);
    void fetchPinnedThreadIdSet(api).then(
      (ids) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ids);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve("timeout");
      },
    );
  });
}

const querySchema = conversationsQuerySchema.extend({
  unresolved: z.literal("1").optional(),
  afterId: z.string().cuid().optional(),
  /** Soft-pull friends + groups once — runs after the list is returned. */
  syncFriends: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
});

export async function GET(request: Request) {
  try {
    return await listConversations(request);
  } catch (error) {
    console.error("[zalo-desk] conversation list failed", error instanceof Error ? error.name : "unknown");
    return jsonError("LOAD_CONV_FAILED", 500);
  }
}

async function listConversations(request: Request) {
  const started = performance.now();
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    accountId: url.searchParams.get("accountId") || undefined,
    take: url.searchParams.get("take") || undefined,
    unresolved: url.searchParams.get("unresolved") ?? undefined,
    afterId: url.searchParams.get("afterId") ?? undefined,
    q: url.searchParams.get("q") || undefined,
    since: url.searchParams.get("since") || undefined,
    syncFriends: url.searchParams.get("syncFriends") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const access = await assertAccountAccess(auth.user, parsed.data.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  if (parsed.data.unresolved) {
    const { accountId, take, afterId } = parsed.data;
    const rows = await prisma.zaloDeskConversation.findMany({
      where: { accountId, unresolved: true, ...(afterId ? { id: { gt: afterId } } : {}) },
      orderBy: { id: "asc" },
      take: take + 1,
      select: {
        id: true, accountId: true, threadId: true, threadType: true, title: true,
        nickname: true, avatarUrl: true, lastPreview: true, lastPreviewAuthor: true, lastMessageAt: true,
        unreadCount: true, unresolved: true, peerSeenMsgId: true, peerDeliveredMsgId: true,
      },
    });
    return jsonResponse({
      ok: true,
      conversations: rows.slice(0, take).map(toConversationDto),
      next: rows.length > take ? rows[take - 1]!.id : null,
    }, started, { headers: NO_STORE });
  }

  if (parsed.data.syncFriends) {
    scheduleDirectorySync(parsed.data.accountId);
  }

  const q = parsed.data.q?.trim();
  let api = getLiveApi(parsed.data.accountId);
  if (q && !api && deskPhoneDigits(q)) {
    api = await ensureLiveApi(parsed.data.accountId);
  }
  if (api && !q) void syncDeskAliases(parsed.data.accountId, api);
  const since =
    !q && parsed.data.since ? new Date(parsed.data.since) : null;
  const watermark = new Date();

  const rowsPromise = prisma.zaloDeskConversation.findMany({
    where: {
      accountId: parsed.data.accountId,
      ...(since ? { updatedAt: { gt: since } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { nickname: { contains: q, mode: "insensitive" } },
              { threadId: { contains: q } },
              { lastPreview: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: since
      ? [{ updatedAt: "asc" }, { id: "asc" }]
      : [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: parsed.data.take,
  });

  const pinnedPromise: Promise<Set<string> | "timeout" | null> =
    since || !api ? Promise.resolve(null) : pinsWithinBudget(api);

  let rows = await rowsPromise;
  const pinnedIds = await pinnedPromise;

  if (q) {
    const phoneRows = await findDeskConversationsByPhone({
      accountId: parsed.data.accountId,
      query: q,
      api,
    });
    if (phoneRows.length > 0) {
      const seen = new Set(rows.map((row) => row.id));
      for (const row of phoneRows) {
        if (!seen.has(row.id)) {
          rows.push(row);
          seen.add(row.id);
        }
      }
    }
  }

  if (!since) {
    const titleCounts = new Map<string, number>();
    for (const row of rows) {
      if (row.threadType !== "GROUP" || !row.title?.trim()) continue;
      const key = row.title.trim().toLowerCase();
      if (!key || key === row.threadId.trim().toLowerCase()) continue;
      titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    }
    const hasDuplicateGroups = [...titleCounts.values()].some((n) => n > 1);
    if (hasDuplicateGroups) {
      // Never await merge on the list path — it re-queried DB and delayed
      // the JSON while soft-nav/API requests queued behind it.
      void collapseDuplicateGroupTitles(parsed.data.accountId).catch((err) => {
        console.warn("[zalo-desk] collapse duplicate groups soft-fail", err);
      });
    }
  }

  if (api && !since) {
    const needsPhoneRepair = rows.some(
      (row) =>
        /^\d{6,14}$/.test(row.threadId) &&
        (row.title === row.threadId || !row.avatarUrl),
    );
    if (needsPhoneRepair) {
      void repairPhoneSyncProfiles(api, parsed.data.accountId).catch((err) => {
        console.warn("[zalo-desk] list phone profile repair soft-fail", err);
      });
    } else {
      scheduleDeskAvatarBackfill(
        api,
        rows.map((row) => ({
          id: row.id,
          avatarUrl: row.avatarUrl,
          title: row.title,
          threadId: row.threadId,
          threadType: row.threadType,
        })),
      );
    }
  }

  const phones = q
    ? await deskPhonesByThreadId(rows.map((row) => row.threadId))
    : new Map<string, string>();

  const conversations = rows.map((row) => {
    const dto = toConversationDto(row);
    const phone = phones.get(row.threadId) ?? null;
    const withPhone = phone ? { ...dto, phone } : dto;
    if (pinnedIds == null) return withPhone;
    if (pinnedIds === "timeout") return { ...withPhone, pinned: false };
    return { ...withPhone, pinned: pinnedIds.has(row.threadId) };
  });

  if (!since) {
    conversations.sort((a, b) => {
      const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pin !== 0) return pin;
      const t = b.updatedAt.localeCompare(a.updatedAt);
      if (t !== 0) return t;
      return b.id.localeCompare(a.id);
    });
  }

  const truncated = Boolean(since && rows.length >= parsed.data.take);
  const syncedAt = truncated
    ? rows[rows.length - 1]!.updatedAt.toISOString()
    : watermark.toISOString();

  return jsonResponse(
    { ok: true, conversations, syncedAt, sessionExpired: hasRejectedSession(parsed.data.accountId) },
    started,
    { headers: NO_STORE },
  );
}
