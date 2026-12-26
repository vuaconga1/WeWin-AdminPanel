import "server-only";
import {
  ZaloDeskMsgDirection,
  ZaloDeskPipelineStage,
  ZaloDeskThreadType,
  type ZaloDeskAccount,
  type ZaloDeskContact,
  type ZaloDeskConversation,
  type ZaloDeskMessage,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  publishDeskConversationUpsert,
  publishDeskMessageNew,
} from "@/lib/zalo-desk/realtime";
import { deskMediaSnippet, isWeakOrGarbageDeskBody } from "@/lib/zalo-desk/message-body";
import { readableName } from "@/lib/zalo-desk/mentions";
import { defaultDeskOperatorColor, type DeskOperatorDto } from "@/lib/zalo-desk/operator-appearance";
import { getDeskOperatorProfile } from "@/lib/zalo-desk/operator-profile";
import { deskLinkSnippet, parseDeskMessageMeta, type DeskMessageMeta } from "@/lib/zalo-desk/message-meta";
import type { Prisma } from "@prisma/client";
import type {
  ZaloDeskAccountDto,
  ZaloDeskConversationDto,
  ZaloDeskMessageDto,
} from "@/lib/zalo-desk/realtime-events";

export const leanAccountSelect = {
  id: true,
  label: true,
  displayName: true,
  zaloOwnId: true,
  avatarUrl: true,
  status: true,
  lastError: true,
  historySyncedAt: true,
  lastCatchUpAt: true,
  lastCatchUpInserted: true,
  lastPhoneSyncAt: true,
  lastPhoneSyncInserted: true,
  updatedAt: true,
} as const;

export function toAccountDto(
  row: Pick<
    ZaloDeskAccount,
    | "id"
    | "label"
    | "displayName"
    | "zaloOwnId"
    | "avatarUrl"
    | "status"
    | "lastError"
    | "historySyncedAt"
    | "lastCatchUpAt"
    | "lastCatchUpInserted"
    | "lastPhoneSyncAt"
    | "lastPhoneSyncInserted"
    | "updatedAt"
  >,
  extras?: {
    historyCatchUpRunning?: boolean;
    phoneSyncPhase?: ZaloDeskAccountDto["phoneSyncPhase"];
    phoneSyncDetail?: string | null;
    phoneSyncInserted?: number | null;
    phoneSyncUpdated?: number | null;
  },
): ZaloDeskAccountDto {
  return {
    id: row.id,
    label: row.label,
    displayName: row.displayName,
    zaloOwnId: row.zaloOwnId,
    avatarUrl: row.avatarUrl,
    status: row.status,
    lastError: row.lastError,
    historySyncedAt: row.historySyncedAt
      ? row.historySyncedAt.toISOString()
      : null,
    lastCatchUpAt: row.lastCatchUpAt ? row.lastCatchUpAt.toISOString() : null,
    lastCatchUpInserted:
      typeof row.lastCatchUpInserted === "number"
        ? row.lastCatchUpInserted
        : null,
    historyCatchUpRunning: extras?.historyCatchUpRunning,
    lastPhoneSyncAt: row.lastPhoneSyncAt
      ? row.lastPhoneSyncAt.toISOString()
      : null,
    lastPhoneSyncInserted:
      typeof row.lastPhoneSyncInserted === "number"
        ? row.lastPhoneSyncInserted
        : null,
    phoneSyncPhase: extras?.phoneSyncPhase,
    phoneSyncDetail: extras?.phoneSyncDetail,
    phoneSyncInserted: extras?.phoneSyncInserted,
    phoneSyncUpdated: extras?.phoneSyncUpdated,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toConversationDto(row: Omit<ZaloDeskConversation, "createdAt" | "updatedAt">): ZaloDeskConversationDto {
  return {
    id: row.id,
    accountId: row.accountId,
    threadId: row.threadId,
    threadType: row.threadType,
    title: row.nickname ?? row.title,
    nickname: row.nickname,
    avatarUrl: row.avatarUrl,
    preview: row.lastPreview,
    previewAuthor: row.lastPreviewAuthor,
    updatedAt: row.lastMessageAt.toISOString(),
    unread: row.unreadCount,
    unresolved: row.unresolved,
    peerSeenMsgId: row.peerSeenMsgId ?? null,
    peerDeliveredMsgId: row.peerDeliveredMsgId ?? null,
  };
}

export function toMessageDto(
  row: Omit<ZaloDeskMessage, "createdAt"> & {
    zaloMsgId?: string | null;
    cliMsgId?: string | null;
    reactions?: { icon: string; fromId: string; fromName: string }[];
  },
  currentOperator?: DeskOperatorDto,
): ZaloDeskMessageDto {
  let operator: DeskOperatorDto | undefined;
  if (row.direction === "OUT" && row.sentByUserId) {
    operator = currentOperator?.id === row.sentByUserId ? currentOperator : {
      id: row.sentByUserId,
      name: row.sentByName || row.fromName,
      color: defaultDeskOperatorColor(row.sentByUserId),
    };
  }
  return {
    id: row.id,
    conversationId: row.conversationId,
    direction: row.direction,
    fromId: row.fromId,
    fromName: row.fromName,
    operator,
    body: row.body,
    mediaUrl: row.mediaUrl,
    mediaType: row.mediaType,
    thumbUrl: row.thumbUrl ?? null,
    sentAt: row.sentAt.toISOString(),
    zaloMsgId: row.zaloMsgId ?? null,
    cliMsgId: row.cliMsgId ?? null,
    meta: parseDeskMessageMeta(row.meta),
    recalled: Boolean(row.recalled),
    reactions: row.reactions ?? [],
  };
}

async function toLiveMessageDto(
  row: ZaloDeskMessage & {
    reactions?: { icon: string; fromId: string; fromName: string }[];
  },
): Promise<ZaloDeskMessageDto> {
  const reactions = row.reactions ?? await prisma.zaloDeskReaction.findMany({
    where: { messageId: row.id },
    select: { icon: true, fromId: true, fromName: true },
    take: 40,
  });
  const withReactions = { ...row, reactions };
  if (row.direction !== "OUT" || !row.sentByUserId) return toMessageDto(withReactions);
  const profile = await getDeskOperatorProfile(row.sentByUserId).catch(error => {
    console.error("[zalo-desk] operator profile unavailable", error);
    return null;
  });
  return toMessageDto(withReactions, profile?.operator);
}

export async function listAccountsForAccess(
  access: string[] | "all",
): Promise<ZaloDeskAccountDto[]> {
  const { isHistorySyncRunning } = await import("@/lib/zalo-desk/history-sync");
  const { phoneSyncExtras } = await import("@/lib/zalo-desk/phone-sync");
  const rows = await prisma.zaloDeskAccount.findMany({
    where: access === "all"
      ? { label: { in: ["NTL", "XVNT"] } }
      : { id: { in: access } },
    select: leanAccountSelect,
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  return rows.map((row) =>
    toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(row.id),
      ...phoneSyncExtras(row.id),
    }),
  );
}

const existingMessageSelect = {
  id: true,
  sentAt: true,
  mediaUrl: true,
  mediaType: true,
  thumbUrl: true,
  zaloMsgId: true,
  cliMsgId: true,
  direction: true,
  body: true,
  fromName: true,
  sentByUserId: true,
} as const;

async function findStoredMessage(conversationId: string, zaloMsgId?: string | null, cliMsgId?: string | null) {
  if (zaloMsgId) {
    const match = await prisma.zaloDeskMessage.findUnique({
      where: { conversationId_zaloMsgId: { conversationId, zaloMsgId } },
      select: existingMessageSelect,
    });
    if (match) return match;
  }
  if (!cliMsgId) return null;
  return prisma.zaloDeskMessage.findFirst({
    where: { conversationId, cliMsgId, ...(zaloMsgId ? { zaloMsgId: null } : {}) },
    select: existingMessageSelect,
    orderBy: { sentAt: "desc" },
  });
}

function isUniqueConflict(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "P2002";
}

/**
 * Enrich a row already stored from phone sync / catch-up when live or cloud
 * history later provides media URLs, correct isSelf direction, or better text.
 */
async function backfillExistingMessage(
  existing: {
    id: string;
    mediaUrl: string | null;
    mediaType: string | null;
    thumbUrl: string | null;
    zaloMsgId: string | null;
    cliMsgId?: string | null;
    direction?: ZaloDeskMsgDirection;
    sentByUserId: string | null;
    body?: string;
    fromName?: string;
  },
  input: {
    mediaUrl?: string;
    mediaType?: string;
    thumbUrl?: string;
    zaloMsgId?: string;
    cliMsgId?: string;
    body?: string;
    fromName?: string;
    isSelf?: boolean;
  },
): Promise<boolean> {
  const patch: {
    mediaUrl?: string;
    mediaType?: string;
    thumbUrl?: string;
    zaloMsgId?: string;
    cliMsgId?: string;
    direction?: ZaloDeskMsgDirection;
    body?: string;
    fromName?: string;
  } = {};
  if (input.mediaUrl && (!existing.mediaUrl || (input.zaloMsgId &&
      input.mediaType === existing.mediaType && input.mediaUrl !== existing.mediaUrl))) {
    patch.mediaUrl = input.mediaUrl;
    patch.mediaType = input.mediaType || existing.mediaType || undefined;
  } else if (
    input.mediaType &&
    !existing.mediaUrl && (!existing.mediaType || isWeakDeskBody(existing.body ?? "")) &&
    input.mediaType !== existing.mediaType
  ) {
    patch.mediaType = input.mediaType;
  }
  if (input.thumbUrl && input.thumbUrl !== existing.thumbUrl) {
    patch.thumbUrl = input.thumbUrl;
  }
  if (!existing.zaloMsgId && input.zaloMsgId) {
    patch.zaloMsgId = input.zaloMsgId;
  }
  const canReplaceBackupId = existing.cliMsgId?.startsWith("bak:") &&
    existing.zaloMsgId && existing.zaloMsgId === input.zaloMsgId &&
    input.cliMsgId && /^[1-9]\d*$/.test(input.cliMsgId);
  if ((!existing.cliMsgId || canReplaceBackupId) && input.cliMsgId) {
    patch.cliMsgId = input.cliMsgId;
  }
  if (typeof input.isSelf === "boolean") {
    const nextDir = input.isSelf || existing.sentByUserId
      ? ZaloDeskMsgDirection.OUT
      : ZaloDeskMsgDirection.IN;
    if (existing.direction && existing.direction !== nextDir) {
      patch.direction = nextDir;
    }
  }
  const nextBody = input.body?.trim();
  if (
    nextBody &&
    existing.body != null &&
    (isWeakDeskBody(existing.body) ||
      (isWeakDeskBody(nextBody) === false &&
        existing.body !== nextBody &&
        nextBody.length > existing.body.length))
  ) {
    // Prefer human text / media labels over raw JSON / id dumps.
    if (!isWeakDeskBody(nextBody) && (isWeakDeskBody(existing.body) ||
        (input.mediaType === "link" && nextBody.includes(existing.body)))) {
      patch.body = nextBody.slice(0, 8_000);
    } else if (
      isWeakDeskBody(existing.body) &&
      isWeakDeskBody(nextBody) &&
      nextBody !== existing.body && !existing.mediaUrl
    ) {
      patch.body = nextBody.slice(0, 8_000);
    }
  }
  if (
    input.fromName &&
    existing.fromName != null &&
    input.fromName.trim() &&
    input.fromName.trim() !== existing.fromName &&
    !/^\d{6,20}$/.test(input.fromName.trim()) &&
    (existing.fromName === "me" ||
      existing.fromName === existing.id ||
      /^\d{6,20}$/.test(existing.fromName))
  ) {
    patch.fromName = input.fromName.trim().slice(0, 120);
  }
  if (Object.keys(patch).length === 0) return false;
  try {
    await prisma.zaloDeskMessage.update({
      where: { id: existing.id },
      data: patch,
    });
    return true;
  } catch {
    /* unique zaloMsgId race — keep existing row */
    return false;
  }
}

function isWeakDeskBody(body: string): boolean {
  return isWeakOrGarbageDeskBody(body);
}

function conversationPreview(input: {
  body: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
  meta?: DeskMessageMeta | null;
}) {
  if (input.mediaType === "link") {
    return deskLinkSnippet({ body: input.body, url: input.mediaUrl, link: input.meta?.link });
  }
  return (deskMediaSnippet(input.body, input.mediaType) || input.body).slice(0, 500);
}

export async function upsertInboundMessage(input: {
  accountId: string;
  threadId: string;
  threadType: ZaloDeskThreadType;
  title: string;
  fromId: string;
  fromName: string;
  body: string;
  mediaUrl?: string;
  mediaType?: string;
  thumbUrl?: string;
  meta?: DeskMessageMeta | null;
  avatarUrl?: string | null;
  zaloMsgId?: string;
  cliMsgId?: string;
  sentAt: Date;
  isSelf: boolean;
  /** Historical backfill: do not bump unread. Default true for live ingest. */
  countAsUnread?: boolean;
  /** Skip Socket.IO fan-out (bulk history). Default false. */
  silent?: boolean;
}): Promise<"inserted" | "updated" | "unchanged"> {
  const direction = input.isSelf
    ? ZaloDeskMsgDirection.OUT
    : ZaloDeskMsgDirection.IN;
  const preview = conversationPreview(input);
  const countAsUnread = input.countAsUnread !== false;
  const silent = Boolean(input.silent);

  const avatarUrl = input.avatarUrl?.trim() || undefined;
  const rawTitle = (input.title || "").trim();
  const isGroup = input.threadType === ZaloDeskThreadType.GROUP;
  const lastPreviewAuthor = input.isSelf ? "Bạn" : isGroup ? readableName(input.fromName).slice(0, 120) || null : null;
  // Groups: only accept an explicit group title — never the sender display name.
  // DMs: never persist own-name / bare threadId as the peer label when we have better.
  const meaningfulTitle = isGroup
    ? rawTitle &&
      rawTitle !== input.threadId &&
      rawTitle !== input.fromName
      ? rawTitle.slice(0, 120)
      : null
    : rawTitle && rawTitle !== input.threadId && !input.isSelf
      ? rawTitle.slice(0, 120)
      : rawTitle && rawTitle !== input.threadId && input.isSelf
        ? null // OUT: do not rename peer to self / id
        : !input.isSelf && input.fromName && input.fromName !== input.threadId
          ? input.fromName.slice(0, 120)
          : null;

  let existingConv = await prisma.zaloDeskConversation.findUnique({
    where: {
      accountId_threadId: {
        accountId: input.accountId,
        threadId: input.threadId,
      },
    },
    select: { id: true, lastMessageAt: true, title: true },
  });

  // Same group often arrives under another numeric id (phone ZDB vs web).
  // Attach to the row that already has this title instead of creating a twin.
  if (!existingConv && isGroup && meaningfulTitle) {
    const sibling = await prisma.zaloDeskConversation.findFirst({
      where: {
        accountId: input.accountId,
        threadType: ZaloDeskThreadType.GROUP,
        title: { equals: meaningfulTitle, mode: "insensitive" },
      },
      orderBy: { lastMessageAt: "desc" },
      select: { id: true, lastMessageAt: true, title: true },
    });
    existingConv = sibling;
  }

  // Resolve aliases before deduplication. A shared group message belongs to
  // each participating nick, even when the phone provides no client ID.
  const conversation = existingConv ?? await prisma.zaloDeskConversation.upsert({
    where: { accountId_threadId: { accountId: input.accountId, threadId: input.threadId } },
    create: {
      accountId: input.accountId,
      threadId: input.threadId,
      threadType: input.threadType,
      title: (meaningfulTitle || (!isGroup && !input.isSelf && input.fromName) || input.threadId).slice(0, 120),
      avatarUrl: avatarUrl ?? null,
      lastMessageAt: input.sentAt,
      lastPreview: preview,
      lastPreviewAuthor,
      unreadCount: 0,
    },
    update: { threadType: input.threadType },
    select: { id: true, lastMessageAt: true, title: true },
  });

  const lookup = () => findStoredMessage(conversation.id, input.zaloMsgId, input.cliMsgId);
  async function enrich(existing: NonNullable<Awaited<ReturnType<typeof lookup>>>) {
    const updated = await backfillExistingMessage(existing, input);
    const correctedSelf = updated && input.isSelf && existing.direction === "IN";
    if (updated && existing.sentAt.getTime() === conversation.lastMessageAt.getTime() &&
        (correctedSelf || (isGroup && !existing.sentByUserId && lastPreviewAuthor))) {
      await prisma.zaloDeskConversation.updateMany({
        where: { id: conversation.id, lastMessageAt: existing.sentAt },
        data: { lastPreviewAuthor, ...(correctedSelf ? { unreadCount: 0 } : {}) },
      });
    }
    if (updated && !silent && (input.mediaUrl || correctedSelf)) {
      const fresh = await prisma.zaloDeskMessage.findUnique({
        where: { id: existing.id },
        include: { conversation: true },
      });
      if (fresh && fresh.conversationId === conversation.id && fresh.conversation.accountId === input.accountId) {
        publishDeskMessageNew({
          conversationId: fresh.conversationId,
          conversation: toConversationDto(fresh.conversation),
          message: await toLiveMessageDto(fresh),
        });
      }
    }
    return updated ? "updated" as const : "unchanged" as const;
  }
  const existing = await lookup();
  if (existing) return enrich(existing);

  const create = prisma.zaloDeskMessage.create({
    data: {
      conversationId: conversation.id,
      zaloMsgId: input.zaloMsgId || null,
      cliMsgId: input.cliMsgId || null,
      direction,
      fromId: input.fromId,
      fromName: input.fromName,
      body: input.body,
      mediaUrl: input.mediaUrl || null,
      mediaType: input.mediaType || null,
      thumbUrl: input.thumbUrl || null,
      meta: input.meta ? (input.meta as Prisma.InputJsonValue) : undefined,
      sentAt: input.sentAt,
    },
  });
  let message: ZaloDeskMessage;
  try {
    // Change the preview and badge together. A delayed event must not undo a newer reply.
    const bump = direction === ZaloDeskMsgDirection.IN && countAsUnread;
    const newer = input.sentAt >= conversation.lastMessageAt;
    if (newer || bump) {
      [message] = await prisma.$transaction([
        create,
        ...(newer ? [prisma.zaloDeskConversation.updateMany({
          where: { id: conversation.id, lastMessageAt: { lte: input.sentAt } },
          data: {
            lastMessageAt: input.sentAt, lastPreview: preview, lastPreviewAuthor,
            unreadCount: input.isSelf ? 0 : bump ? { increment: 1 } : undefined,
            title: meaningfulTitle || undefined, avatarUrl,
          },
        })] : []),
        // A concurrent incoming message may have won the preview. Only count
        // an older one if it's part of the same unread run after our last reply.
        ...(bump ? [prisma.zaloDeskConversation.updateMany({
          where: {
            id: conversation.id, lastMessageAt: { gt: input.sentAt }, unreadCount: { gt: 0 },
            messages: { none: { conversationId: conversation.id, direction: "OUT", sentAt: { gt: input.sentAt } } },
          },
          data: { unreadCount: { increment: 1 } },
        })] : []),
      ]);
    } else {
      message = await create;
    }
  } catch (error) {
    if (!input.zaloMsgId || !isUniqueConflict(error)) throw error;
    const winner = await lookup();
    if (!winner) throw error;
    return enrich(winner);
  }

  if (
    input.threadType === ZaloDeskThreadType.USER &&
    direction === ZaloDeskMsgDirection.IN &&
    !silent
  ) {
    await upsertContactFromInbound({
      zaloUserId: input.fromId,
      displayName: input.fromName || input.fromId,
      primaryAccountId: input.accountId,
    });
  }

  if (silent) return "inserted";

  const fresh = await prisma.zaloDeskConversation.findUniqueOrThrow({
    where: { id: conversation.id },
  });
  const convDto = toConversationDto(fresh);
  publishDeskConversationUpsert(convDto);
  publishDeskMessageNew({
    conversationId: fresh.id,
    message: await toLiveMessageDto(message),
    conversation: convDto,
  });
  return "inserted";
}

export async function upsertContactFromInbound(input: {
  zaloUserId: string;
  displayName: string;
  primaryAccountId: string;
}): Promise<ZaloDeskContact> {
  return prisma.zaloDeskContact.upsert({
    where: { zaloUserId: input.zaloUserId },
    create: {
      zaloUserId: input.zaloUserId,
      displayName: input.displayName.slice(0, 120),
      pipelineStage: ZaloDeskPipelineStage.NEW,
      primaryAccountId: input.primaryAccountId,
    },
    update: {
      displayName: input.displayName.slice(0, 120),
      primaryAccountId: input.primaryAccountId,
    },
  });
}

export async function recordOutboundMessage(input: {
  conversationId: string;
  fromId: string;
  fromName: string;
  sentByUserId: string;
  body: string;
  mediaUrl?: string | null;
  thumbUrl?: string | null;
  mediaType?: string | null;
  zaloMsgId?: string | null;
  cliMsgId?: string | null;
  sentAt?: Date;
  meta?: DeskMessageMeta | null;
}): Promise<{ message: ZaloDeskMessageDto; conversation: ZaloDeskConversationDto }> {
  const sentAt = input.sentAt ?? new Date();
  const preview = conversationPreview(input);

  const lookup = () => findStoredMessage(input.conversationId, input.zaloMsgId, input.cliMsgId);
  let existing = await lookup();
  let message: ZaloDeskMessage | undefined;
  if (!existing) {
    try {
      message = await prisma.zaloDeskMessage.create({
        data: {
          conversationId: input.conversationId,
          zaloMsgId: input.zaloMsgId || null,
          cliMsgId: input.cliMsgId || null,
          direction: ZaloDeskMsgDirection.OUT,
          fromId: input.fromId,
          fromName: input.fromName,
          sentByUserId: input.sentByUserId,
          sentByName: input.fromName,
          body: input.body,
          mediaUrl: input.mediaUrl || null,
          thumbUrl: input.thumbUrl || null,
          mediaType: input.mediaType || null,
          meta: input.meta ? (input.meta as Prisma.InputJsonValue) : undefined,
          sentAt,
        },
      });
    } catch (error) {
      if (!input.zaloMsgId || !isUniqueConflict(error)) throw error;
      existing = await lookup();
      if (!existing) throw error;
    }
  }
  if (existing) {
    await backfillExistingMessage(existing, {
      mediaUrl: input.mediaUrl || undefined,
      thumbUrl: input.thumbUrl || undefined,
      mediaType: input.mediaType || undefined,
      zaloMsgId: input.zaloMsgId || undefined,
      cliMsgId: input.cliMsgId || undefined,
      body: input.body,
      isSelf: true,
    });
    await prisma.zaloDeskMessage.updateMany({
      where: { id: existing.id, sentByUserId: null },
      data: { direction: ZaloDeskMsgDirection.OUT, sentByUserId: input.sentByUserId, sentByName: input.fromName,
        ...(input.mediaType === "contact" && input.meta?.contact ? {
          body: input.body, mediaType: "contact", meta: input.meta as Prisma.InputJsonValue,
        } : {}),
      },
    });
    message = await prisma.zaloDeskMessage.findUniqueOrThrow({ where: { id: existing.id } });
  }
  if (!message) throw new Error("MESSAGE_NOT_STORED");

  // An echo may have been stored before the send request returned.
  const [updated] = await prisma.zaloDeskConversation.updateManyAndReturn({
    where: { id: input.conversationId, lastMessageAt: { lte: message.sentAt } },
    data: {
      lastMessageAt: message.sentAt,
      lastPreview: preview,
      lastPreviewAuthor: "Bạn",
      unreadCount: 0,
    },
  });
  const conversation = updated ?? await prisma.zaloDeskConversation.findUniqueOrThrow({
    where: { id: input.conversationId },
  });

  const convDto = toConversationDto(conversation);
  const msgDto = await toLiveMessageDto(message);
  publishDeskConversationUpsert(convDto);
  publishDeskMessageNew({
    conversationId: conversation.id,
    message: msgDto,
    conversation: convDto,
  });
  return { message: msgDto, conversation: convDto };
}

export async function markConversationRead(conversationId: string): Promise<boolean> {
  const result = await prisma.zaloDeskConversation.updateMany({
    where: { id: conversationId, unreadCount: { gt: 0 } },
    data: { unreadCount: 0 },
  });
  return result.count > 0;
}

/**
 * Wipe Desk threads/messages for a nick slot (messages cascade).
 * Used when a different Zalo identity logs into the same account row.
 */
export async function purgeAccountDeskData(accountId: string): Promise<number> {
  const deleted = await prisma.zaloDeskConversation.deleteMany({
    where: { accountId },
  });
  await prisma.zaloDeskAccount.update({
    where: { id: accountId },
    data: {
      historySyncedAt: null,
      lastCatchUpAt: null,
      lastCatchUpInserted: null,
      lastPhoneSyncAt: null,
      lastPhoneSyncInserted: null,
      phoneSyncFromSeqId: null,
    },
  });
  // Detach CRM rows from this slot so they are not shown as this nick's book.
  await prisma.zaloDeskContact.updateMany({
    where: { primaryAccountId: accountId },
    data: { primaryAccountId: null },
  });
  return deleted.count;
}
