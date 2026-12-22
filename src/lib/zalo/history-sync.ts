import "server-only";

import { prisma } from "@/lib/db";
import { getZaloServerConfig } from "@/lib/zalo/config";
import { getValidAccessToken, hasStoredOAuthTokens } from "@/lib/zalo/oauth";
import { zaloOaGet, type ZaloOaApiMessage } from "@/lib/zalo/oa-api";
import {
  upsertHistoricalOaMessages,
  type HistoricalOaMessageInput,
} from "@/lib/zalo/store";
import { formatOaReactionNotice } from "@/lib/zalo/reactions";

const USER_PAGE = 50;
const USER_OFFSET_MAX = 9951;
const MESSAGE_PAGE = 10;
const RECENT_PAGE_CAP = 400;
const CONVERSATION_PAGE_CAP = 2000;
const RECENT_COOLDOWN_MS = 30_000;

export type OaHistorySyncPhase =
  | "idle"
  | "recent"
  | "conversations"
  | "followers";

export type OaHistorySyncMode = "recent" | "full";

export type OaHistorySyncStatus = {
  running: boolean;
  phase: OaHistorySyncPhase;
  mode: OaHistorySyncMode | null;
  processedUsers: number;
  totalUsers: number;
  lastHistorySyncAt: string | null;
  lastHistorySyncInserted: number;
  historySyncedAt: string | null;
  lastError: string | null;
  conversationCount: number;
  messageCount: number;
};

type SyncState = {
  running: boolean;
  pendingFull: boolean;
  lastError: string | null;
  phase: OaHistorySyncPhase;
  mode: OaHistorySyncMode | null;
  processedUsers: number;
  totalUsers: number;
  lastRecentAt: number;
};

declare global {
  // eslint-disable-next-line no-var
  var __zaloOaHistorySync: SyncState | undefined;
}

function emptyState(): SyncState {
  return {
    running: false,
    pendingFull: false,
    lastError: null,
    phase: "idle",
    mode: null,
    processedUsers: 0,
    totalUsers: 0,
    lastRecentAt: 0,
  };
}

function state(): SyncState {
  const current = globalThis.__zaloOaHistorySync as
    | (SyncState & { pending?: boolean })
    | undefined;
  if (!current) {
    globalThis.__zaloOaHistorySync = emptyState();
    return globalThis.__zaloOaHistorySync;
  }
  if (typeof current.pendingFull !== "boolean") {
    current.pendingFull = Boolean(current.pending);
    current.phase = current.running ? "followers" : "idle";
    current.mode = current.running ? "full" : null;
    current.processedUsers = current.processedUsers || 0;
    current.totalUsers = current.totalUsers || 0;
    current.lastRecentAt = current.lastRecentAt || 0;
  }
  return current;
}

function historySyncEnabled(): boolean {
  return process.env.ZALO_OA_HISTORY_SYNC !== "0";
}

function asId(value: string | number | undefined): string {
  return String(value ?? "").trim();
}

function messageUserId(msg: ZaloOaApiMessage, oaId: string): string {
  const fromId = asId(msg.from_id);
  const toId = asId(msg.to_id);
  if (fromId && fromId !== oaId) return fromId;
  if (toId && toId !== oaId) return toId;
  return "";
}

function mapHistoryMessage(
  msg: ZaloOaApiMessage,
  oaId: string,
): HistoricalOaMessageInput | null {
  const userId = messageUserId(msg, oaId);
  if (!userId) return null;

  const direction = Number(msg.src) === 0 ? "outbound" : "inbound";
  const type = (msg.type || "text").trim().toLowerCase();
  const rawText = (msg.message || "").trim();
  const mediaUrl = (msg.url || msg.thumb || "").trim() || null;
  let text = rawText;
  let mediaType: string | null = null;

  if (type === "photo") {
    mediaType = "image";
    text = rawText || (msg.description || "").trim() || "đã gửi ảnh";
  } else if (type === "gif") {
    mediaType = "gif";
    text = rawText || (msg.description || "").trim() || "đã gửi GIF";
  } else if (type === "sticker") {
    mediaType = "sticker";
    text = rawText || "đã gửi sticker";
  } else if (type === "voice" || type === "audio") {
    mediaType = "voice";
    text = rawText || "đã gửi tin nhắn thoại";
  } else if (type === "video") {
    mediaType = "video";
    text = rawText || "đã gửi video";
  } else if (type === "file") {
    mediaType = "file";
    text = rawText || (msg.name || "").trim() || "đã gửi file";
  } else if (type === "location") {
    mediaType = "location";
    text = rawText || (msg.location || "").trim() || "đã gửi vị trí";
  } else if (type === "link" || type === "links") {
    mediaType = "link";
    text = rawText || "đã gửi liên kết";
  } else if (type === "nosupport" || type === "business_card") {
    mediaType = "business_card";
    text = rawText || "đã gửi danh thiếp";
  } else if (!text) {
    text = "đã gửi tin nhắn";
  }
  if (!mediaType) {
    text = formatOaReactionNotice(text) || text;
  }

  const zaloMsgId =
    (msg.message_id || "").trim() ||
    `hist:${userId}:${msg.time || 0}:${type}:${text.slice(0, 40)}`;
  const sentAt = new Date(Number(msg.time) || Date.now());
  const inbound = direction === "inbound";

  return {
    oaId,
    userId,
    displayName: inbound
      ? (msg.from_display_name || "").trim() || null
      : (msg.to_display_name || "").trim() || null,
    avatarUrl: inbound
      ? (msg.from_avatar || "").trim() || null
      : (msg.to_avatar || "").trim() || null,
    text,
    zaloMsgId,
    sentAt: Number.isNaN(sentAt.getTime()) ? new Date() : sentAt,
    direction,
    mediaType,
    mediaUrl,
    mediaName: type === "file" ? (msg.name || "").trim() || null : null,
    mediaSize:
      type === "file" && Number.isFinite(Number(msg.size))
        ? Number(msg.size)
        : null,
    payload:
      type === "file"
        ? { name: (msg.name || "").trim() || null, size: msg.size ?? null }
        : type === "link" || type === "links"
          ? { url: mediaUrl, description: (msg.description || "").trim() || null }
          : type === "location"
            ? { location: (msg.location || "").trim() || null }
            : null,
  };
}

function setProgress(
  phase: OaHistorySyncPhase,
  processedUsers: number,
  totalUsers: number,
) {
  const current = state();
  current.phase = phase;
  current.processedUsers = processedUsers;
  current.totalUsers = totalUsers;
}

async function requireSyncContext(): Promise<{
  accessToken: string;
  oaId: string;
}> {
  if (!(await hasStoredOAuthTokens())) {
    throw new Error("ZALO_NOT_AUTHORIZED");
  }
  const accessToken = await getValidAccessToken();
  if (!accessToken) throw new Error("ZALO_OA_TOKEN_UNAVAILABLE");
  const oaId = getZaloServerConfig().oaId;
  if (!oaId) throw new Error("ZALO_OA_ID_MISSING");
  return { accessToken, oaId };
}

async function pullRecentChats(
  accessToken: string,
  oaId: string,
): Promise<{ inserted: number; userIds: string[] }> {
  const userIds = new Set<string>();
  let inserted = 0;
  let lastRecentId = "";

  setProgress("recent", 0, 0);
  for (let page = 0, offset = 0; page < RECENT_PAGE_CAP; page++, offset += MESSAGE_PAGE) {
    const rows = await zaloOaGet<ZaloOaApiMessage[]>(
      "v2.0/oa/listrecentchat",
      { offset, count: MESSAGE_PAGE },
      accessToken,
    );
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) break;
    const firstId = (list[0]?.message_id || "").trim();
    if (firstId && firstId === lastRecentId) break;
    lastRecentId = firstId;
    const mapped = list
      .map((row) => mapHistoryMessage(row, oaId))
      .filter((row): row is HistoricalOaMessageInput => Boolean(row));
    inserted += await upsertHistoricalOaMessages(mapped);
    for (const row of list) {
      const id = messageUserId(row, oaId);
      if (id) userIds.add(id);
    }
    if (list.length < MESSAGE_PAGE) break;
  }

  return { inserted, userIds: [...userIds] };
}

async function storedConversationUserIds(): Promise<string[]> {
  const stored = await prisma.zaloConversation.findMany({
    select: { userId: true },
  });
  return stored.map((row) => row.userId).filter(Boolean);
}

async function listFollowerIds(accessToken: string): Promise<string[]> {
  const ids = new Set<string>();
  for (let offset = 0; offset <= USER_OFFSET_MAX; offset += USER_PAGE) {
    const data = await zaloOaGet<{
      total?: number;
      users?: Array<{ user_id?: string | number }>;
    }>("v3.0/oa/user/getlist", { offset, count: USER_PAGE }, accessToken);
    const users = Array.isArray(data?.users) ? data.users : [];
    for (const user of users) {
      const id = asId(user.user_id);
      if (id) ids.add(id);
    }
    const total = Number(data?.total || 0);
    if (users.length < USER_PAGE || (total > 0 && offset + users.length >= total)) {
      break;
    }
  }
  return [...ids];
}

async function pullConversation(
  accessToken: string,
  oaId: string,
  userId: string,
): Promise<number> {
  let inserted = 0;
  let lastPageId = "";

  for (let page = 0, offset = 0; page < CONVERSATION_PAGE_CAP; page++, offset += MESSAGE_PAGE) {
    const rows = await zaloOaGet<ZaloOaApiMessage[]>(
      "v2.0/oa/conversation",
      { user_id: userId, offset, count: MESSAGE_PAGE },
      accessToken,
    );
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) break;
    const firstId = (list[0]?.message_id || "").trim();
    if (firstId && firstId === lastPageId) break;
    lastPageId = firstId;

    const mapped = list
      .map((row) => mapHistoryMessage(row, oaId))
      .filter((row): row is HistoricalOaMessageInput => Boolean(row));
    inserted += await upsertHistoricalOaMessages(mapped);
    if (list.length < MESSAGE_PAGE) break;
  }

  return inserted;
}

async function pullUsers(
  accessToken: string,
  oaId: string,
  userIds: string[],
  phase: OaHistorySyncPhase,
  reason: string,
): Promise<{ inserted: number; failed: number }> {
  let inserted = 0;
  let failed = 0;
  setProgress(phase, 0, userIds.length);
  for (let i = 0; i < userIds.length; i++) {
    const userId = userIds[i]!;
    try {
      inserted += await pullConversation(accessToken, oaId, userId);
    } catch (err) {
      failed += 1;
      console.warn("[zalo-oa] conversation sync failed", userId.slice(-6), err);
    }
    setProgress(phase, i + 1, userIds.length);
    if ((i + 1) % 25 === 0 || i + 1 === userIds.length) {
      console.info(
        `[zalo-oa] history sync ${reason} ${phase}: ${i + 1}/${userIds.length} users inserted=${inserted} failed=${failed}`,
      );
    }
  }
  return { inserted, failed };
}

async function markSyncProgress(inserted: number, complete: boolean): Promise<void> {
  const now = new Date();
  await prisma.zaloOaCredential.update({
    where: { id: "shared" },
    data: {
      lastHistorySyncAt: now,
      lastHistorySyncInserted: inserted,
      ...(complete ? { historySyncedAt: now } : {}),
    },
  });
}

export async function getOaHistorySyncStatus(): Promise<OaHistorySyncStatus> {
  const [row, conversationCount, messageCount] = await Promise.all([
    prisma.zaloOaCredential.findUnique({
      where: { id: "shared" },
      select: {
        historySyncedAt: true,
        lastHistorySyncAt: true,
        lastHistorySyncInserted: true,
      },
    }),
    prisma.zaloConversation.count(),
    prisma.zaloMessage.count(),
  ]);
  const current = state();
  return {
    running: current.running,
    phase: current.running ? current.phase : "idle",
    mode: current.running ? current.mode : null,
    processedUsers: current.processedUsers,
    totalUsers: current.totalUsers,
    lastHistorySyncAt: row?.lastHistorySyncAt?.toISOString() || null,
    lastHistorySyncInserted: row?.lastHistorySyncInserted ?? 0,
    historySyncedAt: row?.historySyncedAt?.toISOString() || null,
    lastError: current.lastError,
    conversationCount,
    messageCount,
  };
}

async function runOaRecentSync(reason: string): Promise<void> {
  const current = state();
  current.running = true;
  current.mode = "recent";
  current.lastError = null;
  const started = Date.now();
  let inserted = 0;

  try {
    const { accessToken, oaId } = await requireSyncContext();
    const recent = await pullRecentChats(accessToken, oaId);
    inserted += recent.inserted;
    const stored = await storedConversationUserIds();
    const pulled = await pullUsers(
      accessToken,
      oaId,
      stored,
      "conversations",
      reason,
    );
    inserted += pulled.inserted;
    await markSyncProgress(inserted, pulled.failed === 0);
    if (pulled.failed > 0) current.lastError = `SYNC_PARTIAL_${pulled.failed}`;
    current.lastRecentAt = Date.now();
    console.info(
      `[zalo-oa] history sync ${reason} recent: conversations=${stored.length} inserted=${inserted} failed=${pulled.failed} ms=${Date.now() - started}`,
    );
  } catch (err) {
    current.lastError = err instanceof Error ? err.message : "SYNC_FAILED";
    console.warn("[zalo-oa] history sync failed", reason, current.lastError);
  } finally {
    current.running = false;
    current.phase = "idle";
    current.mode = null;
    if (current.pendingFull) {
      current.pendingFull = false;
      scheduleOaHistorySync("queued");
    }
  }
}

async function runOaHistorySync(reason: string): Promise<void> {
  const current = state();
  current.running = true;
  current.mode = "full";
  current.lastError = null;
  const started = Date.now();
  let inserted = 0;

  try {
    const { accessToken, oaId } = await requireSyncContext();
    const recent = await pullRecentChats(accessToken, oaId);
    inserted += recent.inserted;

    const pulledIds = new Set<string>();
    const stored = await storedConversationUserIds();
    for (const id of stored) pulledIds.add(id);
    const known = await pullUsers(
      accessToken,
      oaId,
      stored,
      "conversations",
      reason,
    );
    inserted += known.inserted;
    await markSyncProgress(inserted, false);
    current.lastRecentAt = Date.now();

    let followerIds: string[] = [];
    try {
      followerIds = (await listFollowerIds(accessToken)).filter(
        (id) => !pulledIds.has(id),
      );
    } catch (err) {
      console.warn("[zalo-oa] user/getlist failed, keeping recent + stored threads", err);
    }

    const followers = await pullUsers(
      accessToken,
      oaId,
      followerIds,
      "followers",
      reason,
    );
    inserted += followers.inserted;
    const failed = known.failed + followers.failed;
    await markSyncProgress(inserted, failed === 0);
    if (failed > 0) current.lastError = `SYNC_PARTIAL_${failed}`;
    console.info(
      `[zalo-oa] history sync ${reason}: users=${stored.length + followerIds.length} inserted=${inserted} failed=${failed} ms=${Date.now() - started}`,
    );
  } catch (err) {
    current.lastError = err instanceof Error ? err.message : "SYNC_FAILED";
    console.warn("[zalo-oa] history sync failed", reason, current.lastError);
  } finally {
    current.running = false;
    current.phase = "idle";
    current.mode = null;
    if (current.pendingFull) {
      current.pendingFull = false;
      scheduleOaHistorySync("queued");
    }
  }
}

/** Full Official-API history pull. Safe to call on every panel login. */
export function scheduleOaHistorySync(reason: string): void {
  if (!historySyncEnabled()) return;
  const current = state();
  if (current.running) {
    current.pendingFull = true;
    return;
  }
  void runOaHistorySync(reason);
}

/** Fast inbox catch-up: recent chats + threads already in DB. */
export function scheduleOaRecentSync(reason: string): void {
  if (!historySyncEnabled()) return;
  const current = state();
  if (current.running) return;
  if (Date.now() - current.lastRecentAt < RECENT_COOLDOWN_MS) return;
  void runOaRecentSync(reason);
}

export async function runOaHistorySyncNow(reason: string): Promise<OaHistorySyncStatus> {
  if (!historySyncEnabled()) return getOaHistorySyncStatus();
  const current = state();
  if (current.running) {
    current.pendingFull = true;
    return getOaHistorySyncStatus();
  }
  await runOaHistorySync(reason);
  return getOaHistorySyncStatus();
}
