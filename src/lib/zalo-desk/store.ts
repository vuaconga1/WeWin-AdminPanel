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
    | "updatedAt"
  >,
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
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toConversationDto(row: ZaloDeskConversation): ZaloDeskConversationDto {
  return {
    id: row.id,
    accountId: row.accountId,
    threadId: row.threadId,
    threadType: row.threadType,
    title: row.title,
    avatarUrl: row.avatarUrl,
    preview: row.lastPreview,
    updatedAt: row.lastMessageAt.toISOString(),
    unread: row.unreadCount,
  };
}

export function toMessageDto(row: ZaloDeskMessage): ZaloDeskMessageDto {
  return {
    id: row.id,
    conversationId: row.conversationId,
    direction: row.direction,
    fromId: row.fromId,
    fromName: row.fromName,
    body: row.body,
    mediaUrl: row.mediaUrl,
    mediaType: row.mediaType,
    sentAt: row.sentAt.toISOString(),
  };
}

export async function listAccountsForAccess(
  access: string[] | "all",
): Promise<ZaloDeskAccountDto[]> {
  const rows = await prisma.zaloDeskAccount.findMany({
    where: access === "all" ? undefined : { id: { in: access } },
    select: leanAccountSelect,
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  return rows.map(toAccountDto);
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
  avatarUrl?: string | null;
  zaloMsgId?: string;
  cliMsgId?: string;
  sentAt: Date;
  isSelf: boolean;
  /** Historical backfill: do not bump unread. Default true for live ingest. */
  countAsUnread?: boolean;
  /** Skip Socket.IO fan-out (bulk history). Default false. */
  silent?: boolean;
}): Promise<boolean> {
  const direction = input.isSelf
    ? ZaloDeskMsgDirection.OUT
    : ZaloDeskMsgDirection.IN;
  const preview = input.body.slice(0, 500);
  const countAsUnread = input.countAsUnread !== false;
  const silent = Boolean(input.silent);

  if (input.zaloMsgId) {
    const existing = await prisma.zaloDeskMessage.findUnique({
      where: { zaloMsgId: input.zaloMsgId },
      select: { id: true, mediaUrl: true, mediaType: true },
    });
    if (existing) {
      // Backfill media URL if an earlier parse missed content.params.
      if (!existing.mediaUrl && input.mediaUrl) {
        await prisma.zaloDeskMessage.update({
          where: { id: existing.id },
          data: {
            mediaUrl: input.mediaUrl,
            mediaType: input.mediaType || existing.mediaType || undefined,
          },
        });
      }
      return false;
    }
  }

  const avatarUrl = input.avatarUrl?.trim() || undefined;
  const rawTitle = (input.title || "").trim();
  const isGroup = input.threadType === ZaloDeskThreadType.GROUP;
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

  const existingConv = await prisma.zaloDeskConversation.findUnique({
    where: {
      accountId_threadId: {
        accountId: input.accountId,
        threadId: input.threadId,
      },
    },
    select: { id: true, lastMessageAt: true, title: true },
  });
  const isNewer =
    !existingConv || input.sentAt.getTime() >= existingConv.lastMessageAt.getTime();

  const createTitle = isGroup
    ? meaningfulTitle ||
      (existingConv?.title &&
      existingConv.title !== input.threadId &&
      existingConv.title !== input.fromName
        ? existingConv.title
        : null) ||
      input.threadId
    : meaningfulTitle ||
      (!input.isSelf ? input.fromName : null) ||
      existingConv?.title ||
      input.threadId;

  const conversation = await prisma.zaloDeskConversation.upsert({
    where: {
      accountId_threadId: {
        accountId: input.accountId,
        threadId: input.threadId,
      },
    },
    create: {
      accountId: input.accountId,
      threadId: input.threadId,
      threadType: input.threadType,
      title: String(createTitle).slice(0, 120),
      avatarUrl: avatarUrl ?? null,
      lastMessageAt: input.sentAt,
      lastPreview: preview,
      unreadCount:
        direction === ZaloDeskMsgDirection.IN && countAsUnread ? 1 : 0,
    },
    update: {
      ...(meaningfulTitle ? { title: meaningfulTitle } : {}),
      avatarUrl: avatarUrl ? avatarUrl : undefined,
      ...(isNewer
        ? { lastMessageAt: input.sentAt, lastPreview: preview }
        : {}),
      unreadCount:
        direction === ZaloDeskMsgDirection.IN && countAsUnread
          ? { increment: 1 }
          : undefined,
    },
  });

  const message = await prisma.zaloDeskMessage.create({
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
      sentAt: input.sentAt,
    },
  });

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

  if (silent) return true;

  const fresh = await prisma.zaloDeskConversation.findUniqueOrThrow({
    where: { id: conversation.id },
  });
  const convDto = toConversationDto(fresh);
  publishDeskConversationUpsert(convDto);
  publishDeskMessageNew({
    conversationId: fresh.id,
    message: toMessageDto(message),
    conversation: convDto,
  });
  return true;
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
  body: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  zaloMsgId?: string | null;
  cliMsgId?: string | null;
  sentAt?: Date;
}): Promise<{ message: ZaloDeskMessageDto; conversation: ZaloDeskConversationDto }> {
  const sentAt = input.sentAt ?? new Date();
  const preview = input.body.slice(0, 500);

  const message = await prisma.zaloDeskMessage.create({
    data: {
      conversationId: input.conversationId,
      zaloMsgId: input.zaloMsgId || null,
      cliMsgId: input.cliMsgId || null,
      direction: ZaloDeskMsgDirection.OUT,
      fromId: input.fromId,
      fromName: input.fromName,
      body: input.body,
      mediaUrl: input.mediaUrl || null,
      mediaType: input.mediaType || null,
      sentAt,
    },
  });

  const conversation = await prisma.zaloDeskConversation.update({
    where: { id: input.conversationId },
    data: {
      lastMessageAt: sentAt,
      lastPreview: preview,
    },
  });

  const convDto = toConversationDto(conversation);
  const msgDto = toMessageDto(message);
  publishDeskConversationUpsert(convDto);
  publishDeskMessageNew({
    conversationId: conversation.id,
    message: msgDto,
    conversation: convDto,
  });
  return { message: msgDto, conversation: convDto };
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await prisma.zaloDeskConversation.update({
    where: { id: conversationId },
    data: { unreadCount: 0 },
  });
}
