import "server-only";
import { prisma } from "@/lib/db";
import { decryptMessengerSecret, encryptMessengerSecret } from "@/lib/messenger/crypto";
import {
  fetchFacebookPageProfile,
  fetchFacebookUserName,
  sendFacebookPageMessage,
  subscribeFacebookPage,
} from "@/lib/messenger/graph";

const leanPageSelect = {
  id: true,
  pageId: true,
  name: true,
  createdAt: true,
  updatedAt: true,
} as const;

const leanConversationSelect = {
  id: true,
  pageId: true,
  psid: true,
  displayName: true,
  avatarUrl: true,
  lastMessageAt: true,
  lastPreview: true,
  unreadCount: true,
} as const;

export async function listMessengerPages() {
  return prisma.messengerPage.findMany({
    select: leanPageSelect,
    orderBy: { createdAt: "asc" },
    take: 50,
  });
}

export async function connectMessengerPage(input: {
  pageId: string;
  pageAccessToken: string;
  name?: string;
  createdById: string;
}) {
  const profile = await fetchFacebookPageProfile(input.pageId, input.pageAccessToken);
  await subscribeFacebookPage(profile.id, input.pageAccessToken).catch(() => undefined);
  const tokenCipher = encryptMessengerSecret(input.pageAccessToken);
  return prisma.messengerPage.upsert({
    where: { pageId: profile.id },
    create: {
      pageId: profile.id,
      name: input.name?.trim() || profile.name,
      tokenCipher,
      createdById: input.createdById,
    },
    update: {
      name: input.name?.trim() || profile.name,
      tokenCipher,
    },
    select: leanPageSelect,
  });
}

export async function listMessengerConversations(pageRowId: string, take: number) {
  return prisma.messengerConversation.findMany({
    where: { pageId: pageRowId },
    select: leanConversationSelect,
    orderBy: { lastMessageAt: "desc" },
    take,
  });
}

export async function getMessengerConversation(id: string) {
  return prisma.messengerConversation.findUnique({
    where: { id },
    select: {
      ...leanConversationSelect,
      page: { select: { id: true, pageId: true, name: true, tokenCipher: true } },
    },
  });
}

export async function listMessengerMessages(conversationId: string, take: number) {
  const rows = await prisma.messengerMessage.findMany({
    where: { conversationId },
    select: { id: true, mid: true, direction: true, body: true, sentAt: true },
    orderBy: { sentAt: "desc" },
    take,
  });
  return rows.reverse();
}

export async function markMessengerConversationRead(id: string) {
  await prisma.messengerConversation.update({
    where: { id },
    data: { unreadCount: 0 },
  });
}

async function upsertInbound(page: { id: string; tokenCipher: string }, psid: string, text: string, mid: string | null, sentAt: Date) {
  const token = decryptMessengerSecret(page.tokenCipher);
  const existing = await prisma.messengerConversation.findUnique({
    where: { pageId_psid: { pageId: page.id, psid } },
    select: { id: true, displayName: true },
  });
  const profile = existing?.displayName && existing.displayName !== psid
    ? { name: existing.displayName, avatarUrl: null as string | null }
    : await fetchFacebookUserName(psid, token);
  const preview = text.slice(0, 500);
  const conversation = await prisma.messengerConversation.upsert({
    where: { pageId_psid: { pageId: page.id, psid } },
    create: {
      pageId: page.id,
      psid,
      displayName: profile.name,
      avatarUrl: profile.avatarUrl,
      lastMessageAt: sentAt,
      lastPreview: preview,
      unreadCount: 1,
    },
    update: {
      displayName: profile.name,
      lastMessageAt: sentAt,
      lastPreview: preview,
      unreadCount: { increment: 1 },
    },
    select: { id: true },
  });
  if (mid) {
    await prisma.messengerMessage.upsert({
      where: { conversationId_mid: { conversationId: conversation.id, mid } },
      create: {
        conversationId: conversation.id,
        mid,
        direction: "IN",
        body: text.slice(0, 4000),
        sentAt,
      },
      update: {},
    });
  } else {
    await prisma.messengerMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "IN",
        body: text.slice(0, 4000),
        sentAt,
      },
    });
  }
}

export async function ingestMessengerWebhook(payload: unknown) {
  if (!payload || typeof payload !== "object") return;
  const entries = Array.isArray((payload as { entry?: unknown }).entry)
    ? ((payload as { entry: unknown[] }).entry)
    : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const pageFacebookId = typeof (entry as { id?: unknown }).id === "string"
      ? (entry as { id: string }).id
      : "";
    if (!pageFacebookId) continue;
    const page = await prisma.messengerPage.findUnique({
      where: { pageId: pageFacebookId },
      select: { id: true, tokenCipher: true },
    });
    if (!page) continue;
    const messaging = Array.isArray((entry as { messaging?: unknown }).messaging)
      ? ((entry as { messaging: unknown[] }).messaging)
      : [];
    for (const event of messaging) {
      if (!event || typeof event !== "object") continue;
      const sender = (event as { sender?: { id?: string } }).sender?.id;
      const message = (event as { message?: { mid?: string; text?: string; is_echo?: boolean } }).message;
      if (!sender || !message || message.is_echo) continue;
      const text = (message.text || "").trim() || "[Tin nhắn Messenger]";
      const sentAt = new Date(
        typeof (event as { timestamp?: number }).timestamp === "number"
          ? (event as { timestamp: number }).timestamp
          : Date.now(),
      );
      await upsertInbound(page, sender, text, message.mid ?? null, sentAt);
    }
  }
}

export async function replyMessengerConversation(conversationId: string, text: string) {
  const conversation = await getMessengerConversation(conversationId);
  if (!conversation) return null;
  const token = decryptMessengerSecret(conversation.page.tokenCipher);
  await sendFacebookPageMessage(conversation.page.pageId, token, conversation.psid, text);
  const sentAt = new Date();
  const message = await prisma.messengerMessage.create({
    data: {
      conversationId,
      direction: "OUT",
      body: text.slice(0, 4000),
      sentAt,
    },
    select: { id: true, mid: true, direction: true, body: true, sentAt: true },
  });
  await prisma.messengerConversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: sentAt, lastPreview: text.slice(0, 500), unreadCount: 0 },
  });
  return message;
}
