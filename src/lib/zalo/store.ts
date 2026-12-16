import "server-only";
import { notifyOaTabs } from "@/lib/sidebar-notices-realtime";
import { prisma } from "@/lib/db";
import { getZaloServerConfig } from "@/lib/zalo/config";
import { getValidAccessToken } from "@/lib/zalo/oauth";
import {
  publishConversationUpsert,
  publishMessageNew,
  publishProfileUpdated,
} from "@/lib/zalo/realtime";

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
const ZALO_OA_IMAGE_MIME = new Set(["image/jpeg", "image/jpg", "image/png"]);

function previewOf(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= PREVIEW_MAX) return t;
  return `${t.slice(0, PREVIEW_MAX - 1)}…`;
}

function fallbackDisplayName(userId: string): string {
  const tail = userId.slice(-6) || userId;
  return `Khách Zalo · ${tail}`;
}

function isFallbackDisplayName(name: string, userId: string): boolean {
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
};

export type ZaloConversationDetail = ZaloConversationListItem & {
  messages: ZaloThreadMessage[];
  hasMore: boolean;
};

function mapThreadMessage(m: {
  id: string;
  direction: string;
  text: string;
  mediaType: string | null;
  mediaUrl: string | null;
  sentAt: Date;
  agentName: string | null;
}): ZaloThreadMessage {
  return {
    id: m.id,
    role: m.direction === "outbound" ? ("agent" as const) : ("customer" as const),
    text: m.text,
    at: m.sentAt.toISOString(),
    mediaType: m.mediaType,
    mediaUrl: m.mediaUrl,
    ...(m.agentName ? { agentName: m.agentName } : {}),
  };
}

function mapListRow(row: {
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

/** Ingest OA webhook message into conversation (idempotent on zaloMsgId). */
export async function ingestInboundZaloMessage(opts: {
  oaId: string;
  userId: string;
  text: string;
  zaloMsgId?: string | null;
  timestamp?: string;
  eventName?: string | null;
  direction?: "inbound" | "outbound";
  mediaType?: string | null;
  mediaUrl?: string | null;
  agentName?: string | null;
}): Promise<{ conversationId: string; created: boolean }> {
  const oaId = opts.oaId.trim();
  const userId = opts.userId.trim();
  const text = opts.text.trim();
  const direction = opts.direction === "outbound" ? "outbound" : "inbound";
  const mediaType = (opts.mediaType || "").trim() || null;
  const mediaUrl = (opts.mediaUrl || "").trim() || null;
  if (!oaId || !userId || !text) {
    throw new Error("ZALO_INGEST_INVALID");
  }

  const zaloMsgId = (opts.zaloMsgId || "").trim() || null;
  if (zaloMsgId) {
    const existing = await prisma.zaloMessage.findUnique({
      where: { zaloMsgId },
      select: { conversationId: true },
    });
    if (existing) {
      return { conversationId: existing.conversationId, created: false };
    }
  }

  const sentAt = parseEventTime(opts.timestamp);
  const preview = previewOf(text);

  const result = await prisma.$transaction(async (tx) => {
    const conversation = await tx.zaloConversation.upsert({
      where: { oaId_userId: { oaId, userId } },
      create: {
        oaId,
        userId,
        displayName: fallbackDisplayName(userId),
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        unreadCount: direction === "inbound" ? 1 : 0,
      },
      update: {
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        ...(direction === "inbound"
          ? { unreadCount: { increment: 1 } }
          : { unreadCount: 0 }),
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
          zaloMsgId,
          sentAt,
          agentName:
            direction === "outbound" ? opts.agentName || "OA" : null,
        },
        select: {
          id: true,
          direction: true,
          text: true,
          mediaType: true,
          mediaUrl: true,
          sentAt: true,
          agentName: true,
        },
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
        return {
          conversationId: conversation.id,
          created: false as const,
          message: null,
        };
      }
      throw err;
    }
  });

  if (result.created && direction === "inbound") notifyOaTabs();

  // Best-effort profile (name/avatar). Bounded timeout so webhook stays fast.
  const conversation =
    (await enrichConversationProfile(result.conversationId)) ||
    (await loadConversationListItem(result.conversationId));

  if (result.created && result.message && conversation) {
    const threadMessage: ZaloThreadMessage = {
      id: result.message.id,
      role:
        result.message.direction === "outbound"
          ? "agent"
          : "customer",
      text: result.message.text,
      at: result.message.sentAt.toISOString(),
      mediaType: result.message.mediaType,
      mediaUrl: result.message.mediaUrl,
      ...(result.message.agentName
        ? { agentName: result.message.agentName }
        : {}),
    };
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
            ],
          }
        : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    take,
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
    select: {
      id: true,
      direction: true,
      text: true,
      mediaType: true,
      mediaUrl: true,
      sentAt: true,
      agentName: true,
    },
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

export async function sendZaloReply(opts: {
  conversationId: string;
  text: string;
  agentUserId: string;
  agentName: string;
}): Promise<{ message: ZaloThreadMessage; conversation: ZaloConversationListItem }> {
  const text = opts.text.trim();
  if (!text) throw new Error("EMPTY_TEXT");
  if (text.length > 2000) throw new Error("TEXT_TOO_LONG");

  void getZaloServerConfig();

  // Parallel Neon lookups — sequential round-trips were a major reply delay.
  const [conversation, accessToken] = await Promise.all([
    prisma.zaloConversation.findUnique({
      where: { id: opts.conversationId },
      select: {
        id: true,
        oaId: true,
        userId: true,
        displayName: true,
        avatarUrl: true,
      },
    }),
    getValidAccessToken(),
  ]);
  if (!conversation) throw new Error("CONVERSATION_NOT_FOUND");
  if (!accessToken) throw new Error("ZALO_NOT_AUTHORIZED");

  const res = await fetch(SEND_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      access_token: accessToken,
    },
    body: JSON.stringify({
      recipient: { user_id: conversation.userId },
      message: { text },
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
  const sentAt = new Date();
  const preview = previewOf(text);

  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.zaloMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "outbound",
        text,
        zaloMsgId,
        sentAt,
        agentUserId: opts.agentUserId,
        agentName: opts.agentName,
      },
      select: {
        id: true,
        text: true,
        sentAt: true,
        agentName: true,
      },
    });
    await tx.zaloConversation.update({
      where: { id: conversation.id },
      data: {
        lastMessagePreview: preview,
        lastMessageAt: sentAt,
        unreadCount: 0,
      },
    });
    return msg;
  });

  const message: ZaloThreadMessage = {
    id: created.id,
    role: "agent",
    text: created.text,
    at: created.sentAt.toISOString(),
    agentName: created.agentName || opts.agentName,
  };

  const listItem: ZaloConversationListItem = {
    id: conversation.id,
    oaId: conversation.oaId,
    userId: conversation.userId,
    customerName: conversation.displayName,
    avatarUrl: conversation.avatarUrl,
    preview,
    updatedAt: sentAt.toISOString(),
    unread: 0,
  };

  publishMessageNew({
    conversationId: conversation.id,
    message,
    conversation: listItem,
  });
  publishConversationUpsert(listItem);

  return { message, conversation: listItem };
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
  void getZaloServerConfig();

  const [conversation, accessToken] = await Promise.all([
    prisma.zaloConversation.findUnique({
      where: { id: opts.conversationId },
      select: {
        id: true,
        oaId: true,
        userId: true,
        displayName: true,
        avatarUrl: true,
      },
    }),
    getValidAccessToken(),
  ]);
  if (!conversation) throw new Error("CONVERSATION_NOT_FOUND");
  if (!accessToken) throw new Error("ZALO_NOT_AUTHORIZED");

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
  const sentAt = new Date();
  const text = caption || "[Ảnh]";
  const preview = previewOf(text);

  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.zaloMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "outbound",
        text,
        mediaType: "image",
        mediaUrl: null,
        zaloMsgId,
        sentAt,
        agentUserId: opts.agentUserId,
        agentName: opts.agentName,
      },
      select: {
        id: true,
        text: true,
        mediaType: true,
        mediaUrl: true,
        sentAt: true,
        agentName: true,
        direction: true,
      },
    });
    await tx.zaloConversation.update({
      where: { id: conversation.id },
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
    id: conversation.id,
    oaId: conversation.oaId,
    userId: conversation.userId,
    customerName: conversation.displayName,
    avatarUrl: conversation.avatarUrl,
    preview,
    updatedAt: sentAt.toISOString(),
    unread: 0,
  };

  publishMessageNew({
    conversationId: conversation.id,
    message,
    conversation: listItem,
  });
  publishConversationUpsert(listItem);

  return { message, conversation: listItem };
}
