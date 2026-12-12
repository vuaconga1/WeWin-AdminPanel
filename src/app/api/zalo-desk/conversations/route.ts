import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonResponse } from "@/lib/server-timing";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { scheduleDirectorySync } from "@/lib/zalo-desk/directory-sync";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { scheduleDeskAvatarBackfill } from "@/lib/zalo-desk/profile";
import { conversationsQuerySchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi } from "@/lib/zalo-desk/session-manager";
import { toConversationDto } from "@/lib/zalo-desk/store";
import { fetchPinnedThreadIdSet } from "@/lib/zalo-desk/thread-prefs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = conversationsQuerySchema.extend({
  /** Soft-pull friends + groups once — runs after the list is returned. */
  syncFriends: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
});

export async function GET(request: Request) {
  const started = performance.now();
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = querySchema.safeParse({
    accountId: url.searchParams.get("accountId") || undefined,
    take: url.searchParams.get("take") || undefined,
    q: url.searchParams.get("q") || undefined,
    since: url.searchParams.get("since") || undefined,
    syncFriends: url.searchParams.get("syncFriends") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const access = await assertAccountAccess(auth.user, parsed.data.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  if (parsed.data.syncFriends) {
    scheduleDirectorySync(parsed.data.accountId);
  }

  const api = getLiveApi(parsed.data.accountId);
  const q = parsed.data.q?.trim();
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

  const pinnedPromise =
    since || !api
      ? Promise.resolve(null)
      : fetchPinnedThreadIdSet(api);

  const [rows, pinnedIds] = await Promise.all([rowsPromise, pinnedPromise]);

  if (api && !since) {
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

  const conversations = rows.map((row) => {
    const dto = toConversationDto(row);
    if (!pinnedIds) return dto;
    return { ...dto, pinned: pinnedIds.has(row.threadId) };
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
    { ok: true, conversations, syncedAt },
    started,
    { headers: NO_STORE },
  );
}
