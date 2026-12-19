import "server-only";
import { ThreadType, type API, type Reaction, type Undo } from "zca-js";
import { prisma } from "@/lib/db";
import { deskIconFromZalo } from "@/lib/zalo-desk/message-meta";
import {
  publishDeskConversationUpsert,
  publishDeskMessageNew,
  publishDeskTyping,
} from "@/lib/zalo-desk/realtime";
import { toConversationDto, toMessageDto } from "@/lib/zalo-desk/store";
import { getDeskOperatorProfile } from "@/lib/zalo-desk/operator-profile";

const RECALLED_BODY = "Tin nhắn đã được thu hồi";

async function loadMessageDto(messageId: string) {
  const row = await prisma.zaloDeskMessage.findUnique({
    where: { id: messageId },
    include: {
      conversation: true,
      reactions: { select: { icon: true, fromId: true, fromName: true }, take: 40 },
    },
  });
  if (!row) return null;
  const operator = row.direction === "OUT" && row.sentByUserId
    ? (await getDeskOperatorProfile(row.sentByUserId).catch(() => null))?.operator
    : undefined;
  return {
    conversation: row.conversation,
    message: toMessageDto(row, operator),
  };
}

export async function publishDeskMessageState(messageId: string) {
  const loaded = await loadMessageDto(messageId);
  if (!loaded) return;
  const conversation = toConversationDto(loaded.conversation);
  publishDeskConversationUpsert(conversation);
  publishDeskMessageNew({
    conversationId: loaded.conversation.id,
    conversation,
    message: loaded.message,
  });
}

function reactionContent(reaction: Reaction) {
  let content = reaction.data.content as unknown;
  if (typeof content === "string") {
    try { content = JSON.parse(content); } catch { return null; }
  }
  if (!content || typeof content !== "object") return null;
  return content as { rMsg?: { gMsgID?: string; cMsgID?: string }[]; rIcon?: string; rType?: number };
}

export async function applyDeskReaction(accountId: string, reaction: Reaction) {
  const content = reactionContent(reaction);
  if (!content) return;
  const icon = deskIconFromZalo(content.rIcon);
  const refs = Array.isArray(content.rMsg) ? content.rMsg : [];
  for (const ref of refs.slice(0, 8)) {
    const zaloMsgId = ref.gMsgID ? String(ref.gMsgID) : "";
    const cliMsgId = ref.cMsgID ? String(ref.cMsgID) : "";
    if (!zaloMsgId && !cliMsgId) continue;
    const row = await prisma.zaloDeskMessage.findFirst({
      where: {
        conversation: {
          accountId,
          threadId: reaction.threadId,
          threadType: reaction.isGroup ? "GROUP" : "USER",
        },
        OR: [
          ...(zaloMsgId ? [{ zaloMsgId }] : []),
          ...(cliMsgId ? [{ cliMsgId }] : []),
        ],
      },
      select: { id: true },
    });
    if (!row) continue;
    const fromId = String(reaction.data.uidFrom || "");
    if (!fromId) continue;
    if (!icon || content.rType === -1) {
      await prisma.zaloDeskReaction.deleteMany({ where: { messageId: row.id, fromId } });
    } else {
      await prisma.zaloDeskReaction.upsert({
        where: { messageId_fromId: { messageId: row.id, fromId } },
        create: {
          messageId: row.id,
          fromId,
          fromName: String(reaction.data.dName || fromId).slice(0, 120),
          icon,
        },
        update: {
          icon,
          fromName: String(reaction.data.dName || fromId).slice(0, 120),
        },
      });
    }
    await publishDeskMessageState(row.id);
  }
}

export async function saveDeskOwnReaction(messageId: string, fromId: string, fromName: string, icon: string) {
  await prisma.zaloDeskReaction.upsert({
    where: { messageId_fromId: { messageId, fromId } },
    create: { messageId, fromId, fromName: fromName.slice(0, 120), icon },
    update: { icon, fromName: fromName.slice(0, 120) },
  });
  await publishDeskMessageState(messageId);
}

export async function applyDeskUndo(accountId: string, undo: Undo) {
  const zaloMsgId = undo.data.content?.globalMsgId != null ? String(undo.data.content.globalMsgId) : String(undo.data.msgId || "");
  const cliMsgId = undo.data.content?.cliMsgId != null ? String(undo.data.content.cliMsgId) : String(undo.data.cliMsgId || "");
  const row = await prisma.zaloDeskMessage.findFirst({
    where: {
      conversation: {
        accountId,
        threadId: undo.threadId,
        threadType: undo.isGroup ? "GROUP" : "USER",
      },
      OR: [
        ...(zaloMsgId && zaloMsgId !== "0" ? [{ zaloMsgId }] : []),
        ...(cliMsgId && cliMsgId !== "0" ? [{ cliMsgId }] : []),
      ],
    },
    select: { id: true, conversationId: true },
  });
  if (!row) return;
  await prisma.zaloDeskMessage.update({
    where: { id: row.id },
    data: {
      recalled: true,
      body: RECALLED_BODY,
      mediaUrl: null,
      mediaType: null,
      thumbUrl: null,
    },
  });
  await publishDeskMessageState(row.id);
}

export async function markDeskMessageRecalled(messageId: string) {
  await prisma.zaloDeskMessage.update({
    where: { id: messageId },
    data: {
      recalled: true,
      body: RECALLED_BODY,
      mediaUrl: null,
      mediaType: null,
      thumbUrl: null,
    },
  });
  await publishDeskMessageState(messageId);
}

async function updatePeerReceipt(
  accountId: string,
  threadId: string,
  threadType: "USER" | "GROUP",
  msgId: string,
  kind: "seen" | "delivered",
) {
  if (!msgId) return;
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { accountId_threadId: { accountId, threadId } },
    select: { id: true, threadType: true },
  });
  if (!conversation || conversation.threadType !== threadType) return;
  const updated = await prisma.zaloDeskConversation.update({
    where: { id: conversation.id },
    data: kind === "seen" ? { peerSeenMsgId: msgId } : { peerDeliveredMsgId: msgId },
  });
  publishDeskConversationUpsert(toConversationDto(updated));
}

export async function applyDeskSeen(
  accountId: string,
  seen: { threadId: string; type: ThreadType; isSelf?: boolean; data: { msgId?: string; realMsgId?: string } },
) {
  if (seen.isSelf) return;
  const msgId = String(seen.data.realMsgId || seen.data.msgId || "");
  await updatePeerReceipt(
    accountId,
    seen.threadId,
    seen.type === ThreadType.Group ? "GROUP" : "USER",
    msgId,
    "seen",
  );
}

export async function applyDeskDelivered(
  accountId: string,
  delivered: { threadId: string; type: ThreadType; isSelf?: boolean; data: { msgId?: string; realMsgId?: string } },
) {
  if (delivered.isSelf) return;
  const msgId = String(delivered.data.realMsgId || delivered.data.msgId || "");
  await updatePeerReceipt(
    accountId,
    delivered.threadId,
    delivered.type === ThreadType.Group ? "GROUP" : "USER",
    msgId,
    "delivered",
  );
}

export async function applyDeskTyping(
  accountId: string,
  typing: { threadId: string; data: { uid?: string } },
) {
  const fromId = String(typing.data.uid || "");
  if (!fromId) return;
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { accountId_threadId: { accountId, threadId: typing.threadId } },
    select: { id: true, title: true, nickname: true },
  });
  if (!conversation) return;
  publishDeskTyping({
    accountId,
    conversationId: conversation.id,
    threadId: typing.threadId,
    fromId,
    fromName: conversation.nickname || conversation.title || fromId,
  });
}

export async function sendDeskSeen(
  api: API,
  conversation: { threadId: string; threadType: "USER" | "GROUP" },
  messages: { zaloMsgId: string | null; cliMsgId: string | null; fromId: string; sentAt: Date; direction: string }[],
) {
  const ownId = api.getOwnId();
  if (!ownId) return;
  const inbound = messages.filter(row =>
    row.direction === "IN" && row.zaloMsgId && row.cliMsgId &&
    /^[1-9]\d*$/.test(row.zaloMsgId) && /^[1-9]\d*$/.test(row.cliMsgId),
  ).slice(-20);
  if (!inbound.length) return;
  const type = conversation.threadType === "GROUP" ? ThreadType.Group : ThreadType.User;
  const payload = inbound.map(row => ({
    msgId: row.zaloMsgId!,
    cliMsgId: row.cliMsgId!,
    uidFrom: row.fromId,
    idTo: conversation.threadType === "GROUP" ? conversation.threadId : ownId,
    msgType: "webchat",
    st: 0,
    at: 0,
    cmd: 0,
    ts: row.sentAt.getTime(),
  }));
  await api.sendSeenEvent(payload, type).catch(() => undefined);
  await api.sendDeliveredEvent(true, payload, type).catch(() => undefined);
}

export async function sendDeskDelivered(
  api: API,
  conversation: { threadId: string; threadType: "USER" | "GROUP" },
  message: { zaloMsgId?: string; cliMsgId?: string; fromId: string; sentAt: Date },
) {
  if (!message.zaloMsgId || !message.cliMsgId) return;
  if (!/^[1-9]\d*$/.test(message.zaloMsgId) || !/^[1-9]\d*$/.test(message.cliMsgId)) return;
  const ownId = api.getOwnId();
  if (!ownId) return;
  const type = conversation.threadType === "GROUP" ? ThreadType.Group : ThreadType.User;
  await api.sendDeliveredEvent(false, {
    msgId: message.zaloMsgId,
    cliMsgId: message.cliMsgId,
    uidFrom: message.fromId,
    idTo: conversation.threadType === "GROUP" ? conversation.threadId : ownId,
    msgType: "webchat",
    st: 0,
    at: 0,
    cmd: 0,
    ts: message.sentAt.getTime(),
  }, type).catch(() => undefined);
}
