import { ZaloDeskThreadType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { jsonResponse } from "@/lib/server-timing";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { syncGroupChatHistory } from "@/lib/zalo-desk/history";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  enrichDeskConversationProfile,
  fetchMemberProfiles,
} from "@/lib/zalo-desk/profile";
import { publishDeskMessageNew } from "@/lib/zalo-desk/realtime";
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

  // Sparse group threads: return what is already stored, then pull history
  // and push the rows over the desk socket so this response stays on the DB.
  if (
    !parsed.data.before &&
    conversation.threadType === ZaloDeskThreadType.GROUP &&
    rows.length < 10 &&
    api
  ) {
    const historyApi = api;
    const historyTake = parsed.data.take;
    const historyConversation = conversation;
    void (async () => {
      try {
        const inserted = await syncGroupChatHistory({
          api: historyApi,
          accountId: historyConversation.accountId,
          conversationId: historyConversation.id,
          threadId: historyConversation.threadId,
          title: historyConversation.title,
          count: 40,
        });
        if (inserted <= 0) return;
        const freshRows = await prisma.zaloDeskMessage.findMany({
          where: { conversationId: historyConversation.id },
          orderBy: { sentAt: "asc" },
          take: historyTake,
        });
        const freshConv = await prisma.zaloDeskConversation.findUnique({
          where: { id: historyConversation.id },
        });
        if (!freshConv) return;
        const convDto = toConversationDto(freshConv);
        for (const row of freshRows) {
          publishDeskMessageNew({
            conversationId: freshConv.id,
            message: toMessageDto(row),
            conversation: convDto,
          });
        }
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
    { ok: true, messages, senderAvatars },
    started,
    { headers: NO_STORE },
  );
}
