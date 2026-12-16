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
import { isWeakOrGarbageDeskBody } from "@/lib/zalo-desk/message-body";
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

export function toMessageDto(
  row: Omit<ZaloDeskMessage, "createdAt"> & {
    zaloMsgId?: string | null;
    cliMsgId?: string | null;
  },
): ZaloDeskMessageDto {
  return {
    id: row.id,
    conversationId: row.conversationId,
    direction: row.direction,
    fromId: row.fromId,
    fromName: row.fromName,
    body: row.body,
    mediaUrl: row.mediaUrl,
    mediaType: row.mediaType,
    thumbUrl: row.thumbUrl ?? null,
    sentAt: row.sentAt.toISOString(),
    zaloMsgId: row.zaloMsgId ?? null,
    cliMsgId: row.cliMsgId ?? null,
  };
}

export async function listAccountsForAccess(
  access: string[] | "all",
): Promise<ZaloDeskAccountDto[]> {
  const { isHistorySyncRunning } = await import("@/lib/zalo-desk/history-sync");
  const { phoneSyncExtras } = await import("@/lib/zalo-desk/phone-sync");
  const rows = await prisma.zaloDeskAccount.findMany({
    where: access === "all" ? undefined : { id: { in: access } },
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
  mediaUrl: true,
  mediaType: true,
  thumbUrl: true,
  zaloMsgId: true,
  cliMsgId: true,
  direction: true,
  body: true,
  fromName: true,
} as const;

async function findExistingByZaloMsgId(zaloMsgId: string) {
  return prisma.zaloDeskMessage.findUnique({
    where: { zaloMsgId },
    select: {
      ...existingMessageSelect,
      conversationId: true,
      conversation: { select: { accountId: true, threadId: true } },
    },
  });
}

/** A client ID can repeat in other threads, even under the same login. */
async function findExistingByCliMsgId(accountId: string, threadId: string, cliMsgId: string) {
  return prisma.zaloDeskMessage.findFirst({
    where: {
      cliMsgId,
      conversation: { accountId, threadId },
    },
    select: existingMessageSelect,
    orderBy: { sentAt: "desc" },
  });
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
    const nextDir = input.isSelf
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
  const preview = input.body.slice(0, 500);
  const countAsUnread = input.countAsUnread !== false;
  const silent = Boolean(input.silent);

  let byGlobal = input.zaloMsgId ? await findExistingByZaloMsgId(input.zaloMsgId) : null;
  if (byGlobal && (byGlobal.conversation.accountId !== input.accountId ||
      byGlobal.conversation.threadId !== input.threadId)) {
    // Global IDs are unique across Desk slots. Never update a different slot's copy.
    if (!input.cliMsgId) return "unchanged";
    byGlobal = null;
    input = { ...input, zaloMsgId: undefined };
  }
  const existing = byGlobal ?? (input.cliMsgId
    ? await findExistingByCliMsgId(input.accountId, input.threadId, input.cliMsgId)
    : null);
  if (existing) {
    const updated = await backfillExistingMessage(existing, {
      mediaUrl: input.mediaUrl,
      mediaType: input.mediaType,
      thumbUrl: input.thumbUrl,
      zaloMsgId: input.zaloMsgId,
      cliMsgId: input.cliMsgId,
      body: input.body,
      fromName: input.fromName,
      isSelf: input.isSelf,
    });
    if (updated && !silent && input.mediaUrl) {
      const fresh = await prisma.zaloDeskMessage.findUnique({
        where: { id: existing.id },
        include: { conversation: true },
      });
      if (fresh && fresh.conversation.accountId === input.accountId &&
          fresh.conversation.threadId === input.threadId) {
        publishDeskMessageNew({
          conversationId: fresh.conversationId,
          conversation: toConversationDto(fresh.conversation),
          message: toMessageDto(fresh),
        });
      }
    }
    return updated ? "updated" : "unchanged";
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
      select: { id: true, lastMessageAt: true },
    });
    if (sibling) {
      const newer = input.sentAt.getTime() >= sibling.lastMessageAt.getTime();
      const conversation = await prisma.zaloDeskConversation.update({
        where: { id: sibling.id },
        data: {
          ...(newer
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
          thumbUrl: input.thumbUrl || null,
          sentAt: input.sentAt,
        },
      });
      if (!silent) {
        const convDto = toConversationDto(conversation);
        publishDeskConversationUpsert(convDto);
        publishDeskMessageNew({
          conversationId: conversation.id,
          message: toMessageDto(message),
          conversation: convDto,
        });
      }
      return "inserted";
    }
  }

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
      thumbUrl: input.thumbUrl || null,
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

  if (silent) return "inserted";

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
  body: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  zaloMsgId?: string | null;
  cliMsgId?: string | null;
  sentAt?: Date;
}): Promise<{ message: ZaloDeskMessageDto; conversation: ZaloDeskConversationDto }> {
  const sentAt = input.sentAt ?? new Date();
  const preview = input.body.slice(0, 500);

  const convMeta = await prisma.zaloDeskConversation.findUnique({
    where: { id: input.conversationId },
    select: { accountId: true, threadId: true },
  });

  if (input.zaloMsgId) {
    const existing = await findExistingByZaloMsgId(input.zaloMsgId);
    if (existing && existing.conversationId !== input.conversationId) {
      input = { ...input, zaloMsgId: null };
    } else if (existing) {
      await backfillExistingMessage(existing, {
        mediaUrl: input.mediaUrl || undefined,
        mediaType: input.mediaType || undefined,
        zaloMsgId: input.zaloMsgId || undefined,
        cliMsgId: input.cliMsgId || undefined,
        body: input.body,
        isSelf: true,
      });
      const conversation = await prisma.zaloDeskConversation.update({
        where: { id: input.conversationId },
        data: { lastMessageAt: sentAt, lastPreview: preview },
      });
      const message = await prisma.zaloDeskMessage.findUniqueOrThrow({
        where: { id: existing.id },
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
  }

  if (input.cliMsgId && convMeta?.accountId) {
    const existing = await findExistingByCliMsgId(
      convMeta.accountId,
      convMeta.threadId,
      input.cliMsgId,
    );
    if (existing) {
      await backfillExistingMessage(existing, {
        mediaUrl: input.mediaUrl || undefined,
        mediaType: input.mediaType || undefined,
        zaloMsgId: input.zaloMsgId || undefined,
        cliMsgId: input.cliMsgId || undefined,
        body: input.body,
        isSelf: true,
      });
      const conversation = await prisma.zaloDeskConversation.update({
        where: { id: input.conversationId },
        data: { lastMessageAt: sentAt, lastPreview: preview },
      });
      const message = await prisma.zaloDeskMessage.findUniqueOrThrow({
        where: { id: existing.id },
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
  }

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
    },
  });
  // Detach CRM rows from this slot so they are not shown as this nick's book.
  await prisma.zaloDeskContact.updateMany({
    where: { primaryAccountId: accountId },
    data: { primaryAccountId: null },
  });
  return deleted.count;
}
