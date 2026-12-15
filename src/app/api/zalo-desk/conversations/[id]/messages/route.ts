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
import { getLiveApi, restoreAccount } from "@/lib/zalo-desk/session-manager";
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
    },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  const rows = await prisma.zaloDeskMessage.findMany({
    where: {
      conversationId: id,
      ...(parsed.data.before
        ? { sentAt: { lt: new Date(parsed.data.before) } }
        : {}),
    },
    orderBy: { sentAt: "desc" },
    take: parsed.data.take,
  });

  const api = await resolveLiveApi(conversation.accountId);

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

  await markConversationRead(id).catch(() => undefined);

  const messages = rows.reverse().map(toMessageDto);

  let senderAvatars: Record<string, string | null> = {};
  if (api && conversation.threadType === ZaloDeskThreadType.GROUP) {
    const fromIds = [
      ...new Set(
        messages
          .filter((m) => m.direction === "IN")
          .map((m) => m.fromId)
          .filter(Boolean),
      ),
    ].slice(0, 40);
    if (fromIds.length > 0) {
      try {
        const profiles = await fetchMemberProfiles(api, fromIds);
        senderAvatars = Object.fromEntries(
          profiles.map((p) => [p.id, p.avatarUrl]),
        );
      } catch {
        senderAvatars = {};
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
      hasMore: rows.length >= parsed.data.take,
    },
    started,
    { headers: NO_STORE },
  );
}
