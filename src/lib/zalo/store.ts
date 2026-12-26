import "server-only";
import { ZALO_OA_CS_WINDOW_MS } from "./consultation";
import { Prisma } from "@prisma/client";
import { notifyOaTabs } from "@/lib/sidebar-notices-realtime";
import { prisma } from "@/lib/db";
import { getZaloServerConfig } from "@/lib/zalo/config";
import { getValidAccessToken } from "@/lib/zalo/oauth";
import {
  publishConversationUpsert,
  publishMessageNew,
  publishMessageUpdated,
  publishProfileUpdated,
} from "@/lib/zalo/realtime";
import { mergeReaction, parseReactions } from "@/lib/zalo/reactions";

const PREVIEW_MAX = 500;
const LIST_MESSAGE_TAKE = 80;
const PROFILE_BACKFILL_MAX = 5;
const SEND_URL = "https://openapi.zalo.me/v3.0/oa/message/cs";
const UPLOAD_IMAGE_URL = "https://openapi.zalo.me/v2.0/oa/upload/image";
const USER_DETAIL_URL = "https://openapi.zalo.me/v3.0/oa/user/detail";
/** Keep webhook ack under Zalo's ~2s budget. */
const PROFILE_FETCH_TIMEOUT_MS = 1_500;
const PROFILE_REFRESH_TTL_MS = 24 * 60 * 60 * 1000;
/** Official OA CS image limits (jpg/png). */
export const ZALO_OA_IMAGE_MAX_BYTES = 1_048_576;
export const ZALO_OA_GIF_MAX_BYTES = 5_242_880;
export const ZALO_OA_FILE_MAX_BYTES = 5_242_880;
const ZALO_OA_IMAGE_MIME = new Set(["image/jpeg", "image/jpg", "image/png"]);
const ZALO_OA_FILE_EXT = new Set(["pdf", "doc", "docx", "csv"]);
const ZALO_OA_FILE_MIME = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/csv",
  "application/csv",
]);

export function isOaCsWindowOpen(lastInboundAt: Date | null | undefined): boolean {
  if (!lastInboundAt) return false;
  return Date.now() - lastInboundAt.getTime() < ZALO_OA_CS_WINDOW_MS;
}

export function oaFileExt(filename: string): string {
  const m = filename.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m?.[1] || "";
}

export function isOaFileAllowed(filename: string, mimeType: string): boolean {
  const ext = oaFileExt(filename);
  if (ZALO_OA_FILE_EXT.has(ext)) return true;
  return ZALO_OA_FILE_MIME.has(mimeType.toLowerCase().trim());
}

export function previewOf(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= PREVIEW_MAX) return t;
  return `${t.slice(0, PREVIEW_MAX - 1)}…`;
}

export function fallbackDisplayName(userId: string): string {
  const tail = userId.slice(-6) || userId;
  return `Khách Zalo · ${tail}`;
}

export function isFallbackDisplayName(name: string, userId: string): boolean {
  return name === fallbackDisplayName(userId) || name.startsWith("Khách Zalo");
}

function parseEventTime(raw: string | undefined): Date {
  if (!raw) return new Date();
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    const ms = n < 1e12 ? n * 1000 : n;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

export type ZaloConversationListItem = {
  lastInboundAt?: string | null;
  id: string;
  oaId: string;
  userId: string;
  customerName: string;
  avatarUrl: string | null;
  preview: string;
  updatedAt: string;
  unread: number;
};

export type ZaloThreadMessage = {
  id: string;
  role: "customer" | "agent" | "system";
  text: string;
  at: string;
  agentName?: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  zaloMsgId?: string | null;
  quoteZaloMsgId?: string | null;
  quotePreview?: string | null;
  reactions?: { icon: string; from: string; at: string }[];
  payload?: Record<string, unknown> | null;
  deliveredAt?: string | null;
  seenAt?: string | null;
};

export const THREAD_MESSAGE_SELECT = {
  id: true,
  direction: true,
  text: true,
  mediaType: true,
  mediaUrl: true,
  mediaName: true,
  mediaSize: true,
  zaloMsgId: true,
  quoteZaloMsgId: true,
  quotePreview: true,
  reactions: true,
  payload: true,
  deliveredAt: true,
  seenAt: true,
  sentAt: true,
  agentName: true,
} as const;

export type ZaloConversationDetail = ZaloConversationListItem & {
  messages: ZaloThreadMessage[];
  hasMore: boolean;
};

function asPayload(raw: Prisma.JsonValue | null | undefined): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function mapThreadMessage(m: {
  id: string;
  direction: string;
  text: string;
  mediaType: string | null;
  mediaUrl: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  zaloMsgId?: string | null;
  quoteZaloMsgId?: string | null;
  quotePreview?: string | null;
  reactions?: Prisma.JsonValue | null;
  payload?: Prisma.JsonValue | null;
  deliveredAt?: Date | null;
  seenAt?: Date | null;
  sentAt: Date;
  agentName: string | null;
}): ZaloThreadMessage {
  const role =
    m.direction === "outbound"
      ? ("agent" as const)
      : m.direction === "system"
        ? ("system" as const)
        : ("customer" as const);
  const reactions = parseReactions(m.reactions);
  return {
    id: m.id,
    role,
    text: m.text,
    at: m.sentAt.toISOString(),
    mediaType: m.mediaType,
    mediaUrl: m.mediaUrl,
    mediaName: m.mediaName ?? null,
    mediaSize: m.mediaSize ?? null,
    zaloMsgId: m.zaloMsgId ?? null,
    quoteZaloMsgId: m.quoteZaloMsgId ?? null,
    quotePreview: m.quotePreview ?? null,
    ...(reactions.length ? { reactions } : {}),
    payload: asPayload(m.payload),
    deliveredAt: m.deliveredAt ? m.deliveredAt.toISOString() : null,
    seenAt: m.seenAt ? m.seenAt.toISOString() : null,
    ...(m.agentName ? { agentName: m.agentName } : {}),
  };
}

function mapListRow(row: {
  lastInboundAt?: Date | null;
  id: string;
  oaId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  lastMessagePreview: string;
  lastMessageAt: Date;
  unreadCount: number;
}): ZaloConversationListItem {
  return {
    id: row.id,
    oaId: row.oaId,
    userId: row.userId,
    customerName: row.displayName,
    ...(row.lastInboundAt !== undefined ? { lastInboundAt: row.lastInboundAt?.toISOString() ?? null } : {}),
    avatarUrl: row.avatarUrl,
    preview: row.lastMessagePreview,
    updatedAt: row.lastMessageAt.toISOString(),
    unread: row.unreadCount,
  };
}

async function loadConversationListItem(
  conversationId: string,
): Promise<ZaloConversationListItem | null> {
  const row = await prisma.zaloConversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      oaId: true,
      userId: true,
      displayName: true,
      avatarUrl: true,
      lastMessagePreview: true,
      lastMessageAt: true,
      unreadCount: true,
    },
  });
  return row ? mapListRow(row) : null;
}

async function fetchZaloUserProfile(userId: string): Promise<{
  displayName: string | null;
  avatarUrl: string | null;
} | null> {
  const accessToken = await getValidAccessToken();
  if (!accessToken) return null;

  const url = new URL(USER_DETAIL_URL);
  url.searchParams.set("data", JSON.stringify({ user_id: userId }));

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: { access_token: accessToken },
    signal: AbortSignal.timeout(PROFILE_FETCH_TIMEOUT_MS),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as {
    error?: number;
    data?: {
      display_name?: string;
      avatar?: string;
      avatars?: { "120"?: string; "240"?: string };
    };
  } | null;

  if (!res.ok || !json || json.error !== 0 || !json.data) return null;

  const displayName = (json.data.display_name || "").trim() || null;
  const avatarUrl =
    (json.data.avatars?.["120"] || json.data.avatar || "").trim() || null;
  return { displayName, avatarUrl };
}

/** Refresh display name + avatar from OA user/detail when missing or stale. */
export async function enrichConversationProfile(
  conversationId: string,
  opts?: { force?: boolean },
): Promise<ZaloConversationListItem | null> {
  const row = await prisma.zaloConversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatarUrl: true,
      profileFetchedAt: true,
    },
  });
  if (!row) return null;

  const stale =
    !row.profileFetchedAt ||
    Date.now() - row.profileFetchedAt.getTime() > PROFILE_REFRESH_TTL_MS;
  const needsName = isFallbackDisplayName(row.displayName, row.userId);
  const needsAvatar = !row.avatarUrl;
  if (!opts?.force && !stale && !needsName && !needsAvatar) {
    return loadConversationListItem(conversationId);
  }

  try {
    const profile = await fetchZaloUserProfile(row.userId);
    if (!profile) return loadConversationListItem(conversationId);

    const updated = await prisma.zaloConversation.update({
      where: { id: row.id },
      data: {
        ...(profile.displayName ? { displayName: profile.displayName } : {}),
        ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
        profileFetchedAt: new Date(),
      },
      select: {
        id: true,
        oaId: true,
        userId: true,
        displayName: true,
        avatarUrl: true,
        lastMessagePreview: true,
        lastMessageAt: true,
        unreadCount: true,
      },
    });

    const item = mapListRow(updated);
    const nameChanged = item.customerName !== row.displayName;
    const avatarChanged = item.avatarUrl !== row.avatarUrl;
    if (nameChanged || avatarChanged) {
      publishProfileUpdated({
        conversationId: item.id,
        customerName: item.customerName,
        avatarUrl: item.avatarUrl,
      });
      publishConversationUpsert(item);
    }
    return item;
  } catch {
    /* profile enrich must not break webhook / inbox */
    return loadConversationListItem(conversationId);
  }
}

/** Fire-and-forget enrich for list rows still on fallback / missing avatar. */
export function scheduleConversationProfileBackfill(
  rows: ZaloConversationListItem[],
): void {
  const candidates = rows
    .filter(
      (row) =>
        isFallbackDisplayName(row.customerName, row.userId) || !row.avatarUrl,
    )
    .slice(0, PROFILE_BACKFILL_MAX);

  for (const row of candidates) {
    void enrichConversationProfile(row.id);
  }
}

export type HistoricalOaMessageInput = {
  oaId: string;
  userId: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  text: string;
  zaloMsgId: string;
  sentAt: Date;
  direction: "inbound" | "outbound";
  mediaType?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  payload?: Record<string, unknown> | null;
};

/**
 * Persist OA history pulled from Official API.
 * Idempotent on zaloMsgId; does not bump unread or emit per-message notify.
 */
export async function upsertHistoricalOaMessages(
  rows: HistoricalOaMessageInput[],
): Promise<number> {
  if (rows.length === 0) return 0;

  const groups = new Map<string, HistoricalOaMessageInput[]>();
  for (const row of rows) {
    const oaId = row.oaId.trim();
    const userId = row.userId.trim();
    if (!oaId || !userId) continue;
    const key = `${oaId}\t${userId}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  let inserted = 0;
  for (const group of groups.values()) {
    inserted += await upsertHistoricalOaMessagesForUser(group);
  }
  return inserted;
}

async function upsertHistoricalOaMessagesForUser(
  rows: HistoricalOaMessageInput[],
): Promise<number> {
  const oaId = rows[0]!.oaId.trim();
  const userId = rows[0]!.userId.trim();
  if (!oaId || !userId) return 0;

  const displayName =
    rows.map((row) => (row.displayName || "").trim()).find(Boolean) ||
    fallbackDisplayName(userId);
  const avatarUrl =
    rows.map((row) => (row.avatarUrl || "").trim()).find(Boolean) || null;

  const conversation = await prisma.zaloConversation.upsert({
    where: { oaId_userId: { oaId, userId } },
    create: {
      oaId,
      userId,
      displayName,
      avatarUrl,
      lastMessagePreview: previewOf(rows[rows.length - 1]!.text),
      lastMessageAt: rows[rows.length - 1]!.sentAt,
      unreadCount: 0,
      profileFetchedAt: displayName !== fallbackDisplayName(userId) ? new Date() : null,
    },
    update: {
      ...(displayName && !isFallbackDisplayName(displayName, userId)
        ? { displayName }
        : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
    },
    select: { id: true },
  });

  const created = await prisma.zaloMessage.createMany({
    data: rows.map((row) => ({
      conversationId: conversation.id,
      direction: row.direction,
      text: row.text,
      mediaType: row.mediaType || null,
      mediaUrl: row.mediaUrl || null,
      mediaName: row.mediaName || null,
      mediaSize: row.mediaSize ?? null,
      payload: row.payload
        ? (row.payload as Prisma.InputJsonValue)
        : undefined,
      zaloMsgId: row.zaloMsgId,
      sentAt: row.sentAt,
      agentName: row.direction === "outbound" ? "OA" : null,
    })),
    skipDuplicates: true,
  });

  const existing = await prisma.zaloMessage.findMany({
    where: { zaloMsgId: { in: rows.map((row) => row.zaloMsgId) } },
    select: {
      id: true,
      zaloMsgId: true,
      mediaUrl: true,
      mediaType: true,
      mediaName: true,
      mediaSize: true,
      payload: true,
    },
  });
  const existingByZaloId = new Map(
    existing.map((row) => [row.zaloMsgId || "", row]),
  );
  for (const row of rows) {
    const hit = existingByZaloId.get(row.zaloMsgId);
    if (!hit) continue;
    const data: Prisma.ZaloMessageUpdateInput = {};
    if (!hit.mediaUrl && row.mediaUrl) data.mediaUrl = row.mediaUrl;
    if (!hit.mediaType && row.mediaType) data.mediaType = row.mediaType;
    if (!hit.mediaName && row.mediaName) data.mediaName = row.mediaName;
    if (hit.mediaSize == null && row.mediaSize != null) data.mediaSize = row.mediaSize;
    if (!hit.payload && row.payload) {
      data.payload = row.payload as Prisma.InputJsonValue;
    }
    if (Object.keys(data).length === 0) continue;
    await prisma.zaloMessage.update({ where: { id: hit.id }, data });
  }

  const latest = await prisma.zaloMessage.findFirst({
    where: { conversationId: conversation.id },
    orderBy: [{ sentAt: "desc" }, { id: "desc" }],
    select: { text: true, sentAt: true },
  });
  const latestInbound = await prisma.zaloMessage.findFirst({
    where: { conversationId: conversation.id, direction: "inbound" },
    orderBy: [{ sentAt: "desc" }, { id: "desc" }],
    select: { sentAt: true },
  });
  if (latest) {
    await prisma.zaloConversation.update({
      where: { id: conversation.id },
      data: {
        lastMessagePreview: previewOf(latest.text),
        lastMessageAt: latest.sentAt,
        ...(latestInbound ? { lastInboundAt: latestInbound.sentAt } : {}),
      },
    });
  }

  return created.count;
}

/** Ingest OA webhook message into conversation (idempotent on zaloMsgId). */
export async function ingestInboundZaloMessage(opts: {
  oaId: string;
  userId: string;
  text: string;
  zaloMsgId?: string | null;
  timestamp?: string;
  eventName?: string | null;
  direction?: "inbound" | "outbound" | "system";
  mediaType?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  quoteZaloMsgId?: string | null;
  payload?: Record<string, unknown> | null;
  agentName?: string | null;
  bumpUnread?: boolean;
}): Promise<{ conversationId: string; created: boolean }> {
  const oaId = opts.oaId.trim();
  const userId = opts.userId.trim();
  const text = opts.text.trim();
  const direction =
    opts.direction === "outbound"
      ? "outbound"
      : opts.direction === "system"
        ? "system"
        : "inbound";
  const mediaType = (opts.mediaType || "").trim() || null;
  const mediaUrl = (opts.mediaUrl || "").trim() || null;
  if (!oaId || !userId || !text) {
    throw new Error("ZALO_INGEST_INVALID");
  }

  const zaloMsgId = (opts.zaloMsgId || "").trim() || null;
  if (zaloMsgId) {
    const filled = await backfillExistingOaMessage(zaloMsgId, {
      mediaType,
      mediaUrl,
      mediaName: (opts.mediaName || "").trim() || null,
      mediaSize: opts.mediaSize ?? null,
      quoteZaloMsgId: (opts.quoteZaloMsgId || "").trim() || null,
      payload: opts.payload ?? null,
    });
    if (filled) {
      return { conversationId: filled.conversationId, created: false };
    }
  }

  const sentAt = parseEventTime(opts.timestamp);
  const preview = previewOf(text);
  const bumpUnread = opts.bumpUnread ?? direction === "inbound";
  let quotePreview: string | null = null;
  const quoteZaloMsgId = (opts.quoteZaloMsgId || "").trim() || null;
  if (quoteZaloMsgId) {
    const quoted = await prisma.zaloMessage.findUnique({
      where: { zaloMsgId: quoteZaloMsgId },
      select: { text: true },
    });
    quotePreview = quoted?.text ? previewOf(quoted.text) : null;
  }

  const result = await prisma.$transaction(async (tx) => {
    const conversation = await tx.zaloConversation.upsert({
      where: { oaId_userId: { oaId, userId } },
      create: {
        oaId,
        userId,
        displayName: fallbackDisplayName(userId),
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        lastInboundAt: direction === "inbound" ? sentAt : null,
        unreadCount: bumpUnread ? 1 : 0,
      },
      update: {
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        ...(direction === "inbound" ? { lastInboundAt: sentAt } : {}),
        ...(bumpUnread
          ? { unreadCount: { increment: 1 } }
          : direction === "outbound"
            ? { unreadCount: 0 }
            : {}),
      },
      select: { id: true },
    });

    try {
      const msg = await tx.zaloMessage.create({
        data: {
          conversationId: conversation.id,
          direction,
          text,
          mediaType,
          mediaUrl,
          mediaName: (opts.mediaName || "").trim() || null,
          mediaSize: opts.mediaSize ?? null,
          quoteZaloMsgId,
          quotePreview,
          payload: opts.payload
            ? (opts.payload as Prisma.InputJsonValue)
            : undefined,
          zaloMsgId,
          sentAt,
          agentName:
            direction === "outbound" ? opts.agentName || "OA" : null,
        },
        select: THREAD_MESSAGE_SELECT,
      });
      return {
        conversationId: conversation.id,
        created: true as const,
        message: msg,
      };
    } catch (err) {
      if (
        zaloMsgId &&
        err &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: string }).code === "P2002"
      ) {
        await backfillExistingOaMessage(zaloMsgId, {
          mediaType,
          mediaUrl,
          mediaName: (opts.mediaName || "").trim() || null,
          mediaSize: opts.mediaSize ?? null,
          quoteZaloMsgId,
          payload: opts.payload ?? null,
        });
        return {
          conversationId: conversation.id,
          created: false as const,
          message: null,
        };
      }
      throw err;
    }
  });

  if (result.created && bumpUnread) notifyOaTabs();

  // Best-effort profile (name/avatar). Bounded timeout so webhook stays fast.
  const conversation =
    (await enrichConversationProfile(result.conversationId)) ||
    (await loadConversationListItem(result.conversationId));

  if (result.created && result.message && conversation) {
    const threadMessage = mapThreadMessage(result.message);
    publishMessageNew({
      conversationId: result.conversationId,
      message: threadMessage,
      conversation,
    });
    publishConversationUpsert(conversation);
  }

  return {
    conversationId: result.conversationId,
    created: result.created,
  };
}

export async function listZaloConversations(opts: {
  q?: string;
  unreadOnly?: boolean;
  take?: number;
}): Promise<ZaloConversationListItem[]> {
  const take = opts.take ?? 50;
  const q = (opts.q || "").trim();

  const rows = await prisma.zaloConversation.findMany({
    where: {
      ...(opts.unreadOnly ? { unreadCount: { gt: 0 } } : {}),
      ...(q
        ? {
            OR: [
              { displayName: { contains: q, mode: "insensitive" } },
              { lastMessagePreview: { contains: q, mode: "insensitive" } },
              { userId: { contains: q } },
              { phone: { contains: q } },
              { userAlias: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    take,
    select: {
      lastInboundAt: true,
      id: true,
      oaId: true,
      userId: true,
      displayName: true,
      avatarUrl: true,
      lastMessagePreview: true,
      lastMessageAt: true,
      unreadCount: true,
    },
  });

  return rows.map(mapListRow);
}

export async function getZaloConversationDetail(
  id: string,
  opts?: { before?: string | null; take?: number; forceEnrich?: boolean },
): Promise<ZaloConversationDetail | null> {
  // Soft backfill by default; await only when operator forces profile refresh.
  if (opts?.forceEnrich) {
    await enrichConversationProfile(id, { force: true });
  } else {
    void enrichConversationProfile(id);
  }

  const take = Math.min(
    Math.max(opts?.take ?? LIST_MESSAGE_TAKE, 1),
    LIST_MESSAGE_TAKE,
  );
  let beforeAt: Date | null = null;
  if (opts?.before) {
    const d = new Date(opts.before);
    if (!Number.isNaN(d.getTime())) beforeAt = d;
  }

  const row = await prisma.zaloConversation.findUnique({
    where: { id },
    select: {
      id: true,
      oaId: true,
      userId: true,
      displayName: true,
      avatarUrl: true,
      lastMessagePreview: true,
      lastMessageAt: true,
      unreadCount: true,
    },
  });
  if (!row) return null;

  // Latest page first (desc), then reverse for chronological UI.
  const messagesDesc = await prisma.zaloMessage.findMany({
    where: {
      conversationId: id,
      ...(beforeAt ? { sentAt: { lt: beforeAt } } : {}),
    },
    orderBy: { sentAt: "desc" },
    take: take + 1,
    select: THREAD_MESSAGE_SELECT,
  });
  const hasMore = messagesDesc.length > take;
  const page = hasMore ? messagesDesc.slice(0, take) : messagesDesc;
  const messages = page.reverse().map(mapThreadMessage);

  return {
    ...mapListRow(row),
    messages,
    hasMore,
  };
}

export async function markZaloConversationRead(id: string): Promise<boolean> {
  const res = await prisma.zaloConversation.updateMany({
    where: { id },
    data: { unreadCount: 0 },
  });
  if (res.count > 0) {
    const item = await loadConversationListItem(id);
    if (item) publishConversationUpsert(item);
  }
  return res.count > 0;
}

export type OaSendTarget = {
  id: string;
  oaId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  lastInboundAt: Date | null;
};

export async function loadOaSendTarget(
  conversationId: string,
): Promise<{ conversation: OaSendTarget; accessToken: string }> {
  const { oaId } = getZaloServerConfig();
  const [conversation, accessToken] = await Promise.all([
    prisma.zaloConversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        oaId: true,
        userId: true,
        displayName: true,
        avatarUrl: true,
        lastInboundAt: true,
      },
    }),
    getValidAccessToken(),
  ]);
  if (!conversation || conversation.oaId !== oaId) throw new Error("CONVERSATION_NOT_FOUND");
  if (!accessToken) throw new Error("ZALO_NOT_AUTHORIZED");
  return { conversation, accessToken };
}

export async function persistOutboundOaMessage(opts: {
  conversation: OaSendTarget;
  text: string;
  zaloMsgId: string | null;
  agentUserId: string;
  agentName: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  quoteZaloMsgId?: string | null;
  quotePreview?: string | null;
  payload?: Record<string, unknown> | null;
}): Promise<{ message: ZaloThreadMessage; conversation: ZaloConversationListItem }> {
  const sentAt = new Date();
  const preview = previewOf(opts.text);
  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.zaloMessage.create({
      data: {
        conversationId: opts.conversation.id,
        direction: "outbound",
        text: opts.text,
        mediaType: opts.mediaType || null,
        mediaUrl: opts.mediaUrl || null,
        mediaName: opts.mediaName || null,
        mediaSize: opts.mediaSize ?? null,
        zaloMsgId: opts.zaloMsgId,
        quoteZaloMsgId: opts.quoteZaloMsgId || null,
        quotePreview: opts.quotePreview || null,
        payload: opts.payload
          ? (opts.payload as Prisma.InputJsonValue)
          : undefined,
        sentAt,
        agentUserId: opts.agentUserId,
        agentName: opts.agentName,
      },
      select: THREAD_MESSAGE_SELECT,
    });
    await tx.zaloConversation.update({
      where: { id: opts.conversation.id },
      data: {
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        unreadCount: 0,
      },
    });
    return msg;
  });

  const message = mapThreadMessage(created);
  const listItem: ZaloConversationListItem = {
    id: opts.conversation.id,
    oaId: opts.conversation.oaId,
    userId: opts.conversation.userId,
    customerName: opts.conversation.displayName,
    avatarUrl: opts.conversation.avatarUrl,
    preview,
    updatedAt: sentAt.toISOString(),
    unread: 0,
  };
  publishMessageNew({
    conversationId: opts.conversation.id,
    message,
    conversation: listItem,
  });
  publishConversationUpsert(listItem);
  return { message, conversation: listItem };
}

export async function sendZaloReply(opts: {
  conversationId: string;
  text: string;
  quoteMessageId?: string | null;
  agentUserId: string;
  agentName: string;
}): Promise<{ message: ZaloThreadMessage; conversation: ZaloConversationListItem }> {
  const text = opts.text.trim();
  if (!text) throw new Error("EMPTY_TEXT");
  if (text.length > 2000) throw new Error("TEXT_TOO_LONG");

  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);

  const quoteLookup = (opts.quoteMessageId || "").trim() || null;
  let quoteMessageId: string | null = null;
  let quotePreview: string | null = null;
  if (quoteLookup) {
    const quoted = await prisma.zaloMessage.findFirst({
      where: {
        conversationId: conversation.id,
        OR: [{ zaloMsgId: quoteLookup }, { id: quoteLookup }],
      },
      select: { zaloMsgId: true, text: true },
    });
    if (!quoted?.zaloMsgId) throw new Error("QUOTE_NOT_FOUND");
    quoteMessageId = quoted.zaloMsgId;
    quotePreview = previewOf(quoted.text);
  }

  const res = await fetch(SEND_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      access_token: accessToken,
    },
    body: JSON.stringify({
      recipient: { user_id: conversation.userId },
      message: {
        text,
        ...(quoteMessageId ? { quote_message_id: quoteMessageId } : {}),
      },
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });

  const json = (await res.json().catch(() => null)) as {
    error?: number;
    message?: string;
    data?: { message_id?: string };
  } | null;

  if (!res.ok || !json || json.error !== 0) {
    const code = json?.message || `ZALO_SEND_FAILED_${res.status}`;
    throw new Error(code);
  }

  const zaloMsgId = (json.data?.message_id || "").trim() || null;
  return persistOutboundOaMessage({
    conversation,
    text,
    zaloMsgId,
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    quoteZaloMsgId: quoteMessageId,
    quotePreview,
  });
}

export async function sendZaloImage(opts: {
  conversationId: string;
  bytes: Buffer;
  mimeType: string;
  filename: string;
  caption?: string;
  agentUserId: string;
  agentName: string;
}): Promise<{ message: ZaloThreadMessage; conversation: ZaloConversationListItem }> {
  const mime = opts.mimeType.toLowerCase().trim();
  if (!ZALO_OA_IMAGE_MIME.has(mime)) throw new Error("INVALID_IMAGE_TYPE");
  if (opts.bytes.length <= 0) throw new Error("EMPTY_FILE");
  if (opts.bytes.length > ZALO_OA_IMAGE_MAX_BYTES) throw new Error("IMAGE_TOO_LARGE");

  const caption = (opts.caption || "").trim().slice(0, 2000);
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);

  const form = new FormData();
  const contentType = mime === "image/jpg" ? "image/jpeg" : mime;
  const blob = new Blob([new Uint8Array(opts.bytes)], { type: contentType });
  const safeName =
    opts.filename.replace(/[^\w.\-]+/g, "_").slice(0, 80) ||
    (mime.includes("png") ? "image.png" : "image.jpg");
  form.append("file", blob, safeName);

  const uploadRes = await fetch(UPLOAD_IMAGE_URL, {
    method: "POST",
    headers: { access_token: accessToken },
    body: form,
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const uploadJson = (await uploadRes.json().catch(() => null)) as {
    error?: number;
    message?: string;
    data?: { attachment_id?: string };
  } | null;
  if (!uploadRes.ok || !uploadJson || uploadJson.error !== 0) {
    throw new Error(uploadJson?.message || `ZALO_UPLOAD_FAILED_${uploadRes.status}`);
  }
  const attachmentId = (uploadJson.data?.attachment_id || "").trim();
  if (!attachmentId) throw new Error("ZALO_UPLOAD_NO_ATTACHMENT");

  const sendBody = {
    recipient: { user_id: conversation.userId },
    message: {
      ...(caption ? { text: caption } : {}),
      attachment: {
        type: "template",
        payload: {
          template_type: "media",
          elements: [
            {
              media_type: "image" as const,
              attachment_id: attachmentId,
            },
          ],
        },
      },
    },
  };

  const res = await fetch(SEND_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      access_token: accessToken,
    },
    body: JSON.stringify(sendBody),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as {
    error?: number;
    message?: string;
    data?: { message_id?: string };
  } | null;
  if (!res.ok || !json || json.error !== 0) {
    throw new Error(json?.message || `ZALO_SEND_FAILED_${res.status}`);
  }

  const zaloMsgId = (json.data?.message_id || "").trim() || null;
  return persistOutboundOaMessage({
    conversation,
    text: caption || "[Ảnh]",
    zaloMsgId,
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "image",
  });
}

async function backfillExistingOaMessage(
  zaloMsgId: string,
  opts: {
    mediaType?: string | null;
    mediaUrl?: string | null;
    mediaName?: string | null;
    mediaSize?: number | null;
    quoteZaloMsgId?: string | null;
    payload?: Record<string, unknown> | null;
  },
): Promise<{ conversationId: string } | null> {
  const existing = await prisma.zaloMessage.findUnique({
    where: { zaloMsgId },
    select: {
      id: true,
      conversationId: true,
      mediaType: true,
      mediaUrl: true,
      mediaName: true,
      mediaSize: true,
      quoteZaloMsgId: true,
      quotePreview: true,
      payload: true,
    },
  });
  if (!existing) return null;

  const mediaUrl = (opts.mediaUrl || "").trim() || null;
  const mediaName = (opts.mediaName || "").trim() || null;
  const mediaType = (opts.mediaType || "").trim() || null;
  const quoteZaloMsgId = (opts.quoteZaloMsgId || "").trim() || null;
  let quotePreview: string | null = null;
  if (!existing.quotePreview && quoteZaloMsgId) {
    const quoted = await prisma.zaloMessage.findUnique({
      where: { zaloMsgId: quoteZaloMsgId },
      select: { text: true },
    });
    quotePreview = quoted?.text ? previewOf(quoted.text) : null;
  }

  const data: Prisma.ZaloMessageUpdateInput = {};
  if (!existing.mediaUrl && mediaUrl) data.mediaUrl = mediaUrl;
  if (!existing.mediaType && mediaType) data.mediaType = mediaType;
  if (!existing.mediaName && mediaName) data.mediaName = mediaName;
  if (existing.mediaSize == null && opts.mediaSize != null) {
    data.mediaSize = opts.mediaSize;
  }
  if (!existing.quoteZaloMsgId && quoteZaloMsgId) {
    data.quoteZaloMsgId = quoteZaloMsgId;
  }
  if (!existing.quotePreview && quotePreview) data.quotePreview = quotePreview;
  if (!existing.payload && opts.payload) {
    data.payload = opts.payload as Prisma.InputJsonValue;
  }
  if (Object.keys(data).length === 0) {
    return { conversationId: existing.conversationId };
  }

  const updated = await prisma.zaloMessage.update({
    where: { id: existing.id },
    data,
    select: THREAD_MESSAGE_SELECT,
  });
  publishMessageUpdated({
    conversationId: existing.conversationId,
    message: mapThreadMessage(updated),
  });
  return { conversationId: existing.conversationId };
}

async function conversationByOaUser(oaId: string, userId: string) {
  return prisma.zaloConversation.findUnique({
    where: { oaId_userId: { oaId, userId } },
    select: { id: true },
  });
}

export async function applyOaMessageReceipt(opts: {
  oaId: string;
  userId: string;
  msgIds: string[];
  kind: "seen" | "delivered";
}): Promise<void> {
  const conversation = await conversationByOaUser(opts.oaId, opts.userId);
  if (!conversation) return;
  const now = new Date();
  const ids = opts.msgIds.slice(0, 50);
  if (opts.kind === "seen") {
    await prisma.zaloMessage.updateMany({
      where: {
        conversationId: conversation.id,
        zaloMsgId: { in: ids },
        seenAt: null,
      },
      data: { seenAt: now },
    });
  }
  await prisma.zaloMessage.updateMany({
    where: {
      conversationId: conversation.id,
      zaloMsgId: { in: ids },
      deliveredAt: null,
    },
    data: { deliveredAt: now },
  });
  const rows = await prisma.zaloMessage.findMany({
    where: {
      conversationId: conversation.id,
      zaloMsgId: { in: ids },
    },
    select: THREAD_MESSAGE_SELECT,
    take: 50,
  });
  for (const row of rows) {
    publishMessageUpdated({
      conversationId: conversation.id,
      message: mapThreadMessage(row),
    });
  }
}

export async function applyOaReaction(opts: {
  oaId: string;
  userId: string;
  msgId: string;
  icon: string;
  from: string;
}): Promise<void> {
  const conversation = await conversationByOaUser(opts.oaId, opts.userId);
  if (!conversation) return;
  const row = await prisma.zaloMessage.findFirst({
    where: { conversationId: conversation.id, zaloMsgId: opts.msgId },
    select: { id: true, reactions: true },
  });
  if (!row) return;
  const reactions = mergeReaction(row.reactions, {
    icon: opts.icon,
    from: opts.from,
  });
  const updated = await prisma.zaloMessage.update({
    where: { id: row.id },
    data: { reactions: reactions as unknown as Prisma.InputJsonValue },
    select: THREAD_MESSAGE_SELECT,
  });
  publishMessageUpdated({
    conversationId: conversation.id,
    message: mapThreadMessage(updated),
  });
}

export async function applyOaFollow(opts: {
  oaId: string;
  userId: string;
  following: boolean;
}): Promise<void> {
  await ingestInboundZaloMessage({
    oaId: opts.oaId,
    userId: opts.userId,
    text: opts.following ? "đã quan tâm OA" : "đã bỏ quan tâm OA",
    direction: "system",
    bumpUnread: false,
    timestamp: String(Date.now()),
  });
  await prisma.zaloConversation.updateMany({
    where: { oaId: opts.oaId, userId: opts.userId },
    data: { isFollower: opts.following },
  });
}

export async function applyOaChatNow(opts: {
  oaId: string;
  userId: string;
}): Promise<void> {
  const existing = await conversationByOaUser(opts.oaId, opts.userId);
  if (existing) return;
  await ingestInboundZaloMessage({
    oaId: opts.oaId,
    userId: opts.userId,
    text: "đã bấm nhắn tin với OA",
    direction: "system",
    bumpUnread: false,
    timestamp: String(Date.now()),
  });
}

export async function applyOaSubmitInfo(opts: {
  oaId: string;
  userId: string;
  info: {
    name?: string;
    phone?: string;
    user_dob?: string;
    address?: string;
    city?: string;
    district?: string;
    full_address?: {
      user_city?: string;
      user_district?: string;
      user_address?: string;
    };
  };
}): Promise<void> {
  const phone = (opts.info.phone || "").trim() || null;
  const address =
    (opts.info.full_address?.user_address || opts.info.address || "").trim() ||
    null;
  const city =
    (opts.info.full_address?.user_city || opts.info.city || "").trim() || null;
  const district =
    (opts.info.full_address?.user_district || opts.info.district || "").trim() ||
    null;
  await ingestInboundZaloMessage({
    oaId: opts.oaId,
    userId: opts.userId,
    text: "đã chia sẻ thông tin liên hệ",
    direction: "system",
    bumpUnread: true,
    timestamp: String(Date.now()),
  });
  await prisma.zaloConversation.updateMany({
    where: { oaId: opts.oaId, userId: opts.userId },
    data: {
      ...(opts.info.name ? { sharedName: opts.info.name.trim() } : {}),
      ...(phone ? { phone } : {}),
      ...(address ? { address } : {}),
      ...(city ? { city } : {}),
      ...(district ? { district } : {}),
      ...(opts.info.user_dob ? { userDob: opts.info.user_dob.trim() } : {}),
    },
  });
}
