import { ZaloDeskThreadType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { jsonResponse } from "@/lib/server-timing";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import {
  canPullGroupChatHistory,
  markGroupChatHistoryPulled,
  syncGroupChatHistory,
} from "@/lib/zalo-desk/history";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  enrichDeskConversationProfile,
  fetchMemberProfiles,
} from "@/lib/zalo-desk/profile";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import { messagesQuerySchema } from "@/lib/zalo-desk/schemas";
import { applyLinkPreviews } from "@/lib/zalo-desk/link-preview";
import { deskLinkSnippet, parseDeskMessageMeta } from "@/lib/zalo-desk/message-meta";
import { findStoreAttachment, groupAttachments, storePatch } from "@/lib/zalo-desk/media-store";
import { retentionDays } from "@/lib/zalo-desk/media-cleanup";
import { readableName } from "@/lib/zalo-desk/mentions";
import { loadDeskMessageOperators } from "@/lib/zalo-desk/operator-profile";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { sendDeskSeen } from "@/lib/zalo-desk/message-sync";
import {
  markConversationRead,
  toConversationDto,
  toMessageDto,
} from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function resolveLiveApi(accountId: string) {
  let api = getLiveApi(accountId);
  if (!api) {
    await restoreAccount(accountId).catch(() => false);
    api = getLiveApi(accountId);
  }
  return api;
}

export async function GET(request: Request, ctx: Ctx) {
  const started = performance.now();
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const url = new URL(request.url);
  const parsed = messagesQuerySchema.safeParse({
    take: url.searchParams.get("take") || undefined,
    before: url.searchParams.get("before") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
    select: {
      id: true,
      accountId: true,
      threadId: true,
      threadType: true,
      title: true,
      avatarUrl: true,
      lastMessageAt: true,
      lastPreviewAuthor: true,
    },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  const loadPage = () => prisma.zaloDeskMessage.findMany({
    where: {
      conversationId: id,
      ...(parsed.data.before
        ? { sentAt: { lt: new Date(parsed.data.before) } }
        : {}),
    },
    orderBy: { sentAt: "desc" },
    take: parsed.data.take,
      select: {
        id: true, conversationId: true, fromId: true, fromName: true, direction: true,
        sentByUserId: true, sentByName: true,
        sentAt: true, body: true, mediaType: true, mediaUrl: true, thumbUrl: true,
        cliMsgId: true, zaloMsgId: true, meta: true, recalled: true,
        reactions: { select: { icon: true, fromId: true, fromName: true }, take: 40 },
      },
  });

  let rows = await loadPage();
  const api = await resolveLiveApi(conversation.accountId);
  if (api) await applyLinkPreviews(api, rows).catch(() => undefined);
  if (!parsed.data.before && rows[0]?.mediaType === "link" && rows[0].sentAt.getTime() === conversation.lastMessageAt.getTime()) {
    const newest = rows[0];
    const preview = deskLinkSnippet({
      body: newest.body,
      url: newest.mediaUrl,
      link: parseDeskMessageMeta(newest.meta)?.link,
    });
    const refreshed = preview
      ? await prisma.zaloDeskConversation.updateMany({
          where: { id, lastMessageAt: newest.sentAt, lastPreview: { not: preview } },
          data: { lastPreview: preview },
        })
      : { count: 0 };
    if (refreshed.count) {
      const fresh = await prisma.zaloDeskConversation.findUnique({ where: { id } });
      if (fresh) publishDeskConversationUpsert(toConversationDto(fresh));
    }
  }
  const cutoff = Date.now() - retentionDays() * 86_400_000;
  const isGroup = conversation.threadType === ZaloDeskThreadType.GROUP;
  const store = api && isGroup && (!rows.length || rows[0].sentAt.getTime() >= cutoff)
    ? groupAttachments(api, conversation.threadId, rows.at(-1)?.sentAt)
    : null;

  // Always soft-pull recent cloud history for groups when opening the thread.
  // Phone sync may have filled the DB with older rows (>=10) which previously
  // blocked this path and left the UI stuck on stale text-only messages.
  if (
    !parsed.data.before &&
    conversation.threadType === ZaloDeskThreadType.GROUP &&
    api &&
    canPullGroupChatHistory(conversation.id)
  ) {
    markGroupChatHistoryPulled(conversation.id);
    const historyApi = api;
    const historyConversation = conversation;
    void (async () => {
      try {
        const { inserted, updated } = await syncGroupChatHistory({
          api: historyApi,
          accountId: historyConversation.accountId,
          conversationId: historyConversation.id,
          threadId: historyConversation.threadId,
          title: historyConversation.title,
          count: 50,
          anchor: store?.then(items => items.find(item => item.globalId && item.clientId &&
            rows.some(row => row.cliMsgId === item.clientId))?.globalId),
          missingAttachmentIds: rows.flatMap(row =>
            (row.mediaType || row.body === "[media]") && !row.mediaUrl && row.cliMsgId ? [row.cliMsgId] : []
          ),
        });
        if (inserted <= 0 && updated <= 0) return;
        // Conversation upsert only — client soft-refetch merges the page.
        // Avoid flooding the socket with dozens of message_new events.
        const freshConv = await prisma.zaloDeskConversation.findUnique({
          where: { id: historyConversation.id },
        });
        if (freshConv) publishDeskConversationUpsert(toConversationDto(freshConv));
        console.info(
          `[zalo-desk] group history refresh conversation=${historyConversation.id} inserted=${inserted} updated=${updated}`,
        );
      } catch (err) {
        console.warn("[zalo-desk] background group history soft-fail", err);
      }
    })();
  }

  if (api) {
    const needsProfile =
      !conversation.avatarUrl ||
      !conversation.title?.trim() ||
      conversation.title === conversation.threadId ||
      conversation.threadType === ZaloDeskThreadType.GROUP;
    if (needsProfile) {
      void enrichDeskConversationProfile(api, conversation.id);
    }
  }

  const unreadCleared = !parsed.data.before && await markConversationRead(id).catch(() => false);
  if (api && !parsed.data.before) {
    void sendDeskSeen(api, conversation, rows).catch(() => undefined);
  }

  if (store && api) {
    const items = await store;
    const patches = [];
    const matched = new Set<string>();
    const otherIds = items.flatMap(item =>
      item.clientId && !rows.some(row => row.cliMsgId === item.clientId) ? [item.clientId] : []);
    const otherRows = otherIds.length && !parsed.data.before
      ? await prisma.zaloDeskMessage.findMany({
          where: { conversationId: id, cliMsgId: { in: otherIds }, mediaUrl: null,
            sentAt: { gte: new Date(cutoff) } },
          select: { id: true, body: true, mediaType: true, mediaUrl: true,
            fromId: true, sentAt: true, cliMsgId: true, zaloMsgId: true },
          take: otherIds.length,
        })
      : [];
    for (const row of [...rows, ...otherRows]) {
      if (row.sentAt.getTime() < cutoff) continue;
      const item = findStoreAttachment(row, items);
      if (!item) continue;
      matched.add(item.id);
      const patch = storePatch(row, item);
      if (!patch || (row.mediaUrl === patch.mediaUrl && row.body === patch.body &&
          row.mediaType === patch.mediaType)) continue;
      // Don't overwrite a better caption arriving concurrently from live history.
      patches.push(prisma.zaloDeskMessage.updateMany({
        where: { id: row.id, conversationId: id, body: row.body, mediaUrl: row.mediaUrl },
        data: patch,
      }));
      Object.assign(row, patch);
    }
    if (patches.length) await prisma.$transaction(patches).catch(() => undefined);

    // A phone export can omit an entire link or attachment. Require stable
    // identifiers and a known sender before adding a cloud-only message.
    const ownId = api.getOwnId();
    const before = parsed.data.before ? Date.parse(parsed.data.before) : Infinity;
    const floor = rows.length >= parsed.data.take ? rows.at(-1)!.sentAt.getTime() : cutoff;
    const missing = items.filter(item => !matched.has(item.id) && item.globalId &&
      item.owner && item.sentAt && item.sentAt.getTime() >= Math.max(floor, cutoff) &&
      item.sentAt.getTime() < before && !rows.some(row =>
        row.zaloMsgId === item.globalId || (item.clientId && row.cliMsgId === item.clientId) ||
        (row.fromId === item.owner && row.sentAt.getTime() === item.sentAt!.getTime())
      ));
    if (missing.length && ownId) {
      const existing = await prisma.zaloDeskMessage.findMany({
        where: { conversationId: id, cliMsgId: { in: missing.flatMap(i => i.clientId ? [i.clientId] : []) } },
        select: { cliMsgId: true },
      });
      const known = new Set(existing.map(r => r.cliMsgId));
      const data = missing.filter(i => !i.clientId || !known.has(i.clientId)).map(i => ({
        conversationId: id, cliMsgId: i.clientId, zaloMsgId: i.globalId, sentAt: i.sentAt!,
        fromId: i.owner!, fromName: i.owner!, direction: i.owner === ownId ? "OUT" as const : "IN" as const,
        body: i.body, mediaType: i.mediaType, mediaUrl: i.url,
      }));
      if (data.length) {
        const result = await prisma.zaloDeskMessage.createMany({ data, skipDuplicates: true });
        if (result.count) rows = await loadPage();
      }
    }
  }
  const operators = await loadDeskMessageOperators(rows);
  const messages = rows.reverse().map(row => toMessageDto(row, operators.get(row.sentByUserId ?? "")));

  let senderAvatars: Record<string, string | null> = {};
  if (conversation.threadType === ZaloDeskThreadType.GROUP) {
    const fromIds = [
      ...new Set(
        messages
          .filter((m) => m.direction === "IN")
          .map((m) => m.fromId)
          .filter(Boolean),
      ),
    ].slice(0, 40);
    if (fromIds.length > 0) {
      const [peers, profiles] = await Promise.all([
        prisma.zaloDeskConversation.findMany({
          where: {
            accountId: conversation.accountId,
            threadType: ZaloDeskThreadType.USER,
            threadId: { in: fromIds },
          },
          select: { threadId: true, title: true, avatarUrl: true },
          take: fromIds.length,
        }),
        api ? fetchMemberProfiles(api, fromIds, error =>
          retireRejectedSession(conversation.accountId, api, error)
        ).catch(() => []) : [],
      ]);
      const names = new Map(peers.map(peer => [peer.threadId, readableName(peer.title)]));
      for (const peer of peers) senderAvatars[peer.threadId] = peer.avatarUrl;
      for (const profile of profiles) {
        const name = readableName(profile.displayName);
        if (name) names.set(profile.id, name);
        if (profile.avatarUrl) senderAvatars[profile.id] = profile.avatarUrl;
      }
      for (const message of messages) {
        const name = names.get(message.fromId);
        if (name && message.direction === "IN") message.fromName = name;
      }
      // A phone backup can contain only a sender ID. Keep the resolved name
      // for the list even after the member profiles leave the open chat.
      const latest = messages.at(-1);
      if (!parsed.data.before && !conversation.lastPreviewAuthor && latest?.direction === "IN" &&
          latest.sentAt === conversation.lastMessageAt.toISOString()) {
        const name = readableName(latest.fromName);
        if (name) {
          const [updated] = await prisma.zaloDeskConversation.updateManyAndReturn({
            where: { id, lastMessageAt: conversation.lastMessageAt, lastPreviewAuthor: null },
            data: { lastPreviewAuthor: name.slice(0, 120) },
          });
          if (updated) publishDeskConversationUpsert(toConversationDto(updated));
        }
      }
    }
  } else if (
    conversation.threadType === ZaloDeskThreadType.USER &&
    conversation.avatarUrl
  ) {
    senderAvatars = { [conversation.threadId]: conversation.avatarUrl };
  }

  return jsonResponse(
    {
      ok: true,
      messages,
      senderAvatars,
      unreadCleared,
      hasMore: rows.length >= parsed.data.take,
    },
    started,
    { headers: NO_STORE },
  );
}
