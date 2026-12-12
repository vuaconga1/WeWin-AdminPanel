import "server-only";
import type { ZaloDeskConversation } from "@prisma/client";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { ZaloDeskThreadType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { getLiveApi, restoreAccount } from "@/lib/zalo-desk/session-manager";
import type { SessionUser } from "@/lib/session";

export function toZaloThreadType(
  threadType: ZaloDeskThreadType,
): ThreadType {
  return threadType === ZaloDeskThreadType.GROUP
    ? ThreadType.Group
    : ThreadType.User;
}

export async function loadConversationForDesk(
  user: SessionUser,
  conversationId: string,
): Promise<
  | { ok: true; conversation: ZaloDeskConversation }
  | { ok: false; status: number; code: string }
> {
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id: conversationId },
  });
  if (!conversation) return { ok: false, status: 404, code: "NOT_FOUND" };

  const access = await assertAccountAccess(user, conversation.accountId);
  if (!access.ok) {
    return { ok: false, status: access.status, code: access.code };
  }
  return { ok: true, conversation };
}

export async function ensureLiveApi(
  accountId: string,
): Promise<API | null> {
  let api = getLiveApi(accountId);
  if (!api) {
    await restoreAccount(accountId).catch(() => false);
    api = getLiveApi(accountId);
  }
  return api;
}

export async function requireLiveConversation(
  user: SessionUser,
  conversationId: string,
): Promise<
  | {
      ok: true;
      conversation: ZaloDeskConversation;
      api: API;
      threadType: ThreadType;
    }
  | { ok: false; status: number; code: string }
> {
  const loaded = await loadConversationForDesk(user, conversationId);
  if (!loaded.ok) return loaded;

  const api = await ensureLiveApi(loaded.conversation.accountId);
  if (!api) return { ok: false, status: 409, code: "ACCOUNT_NOT_CONNECTED" };

  return {
    ok: true,
    conversation: loaded.conversation,
    api,
    threadType: toZaloThreadType(loaded.conversation.threadType),
  };
}
