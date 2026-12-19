import { NextResponse } from "next/server";
import { DestType, ThreadType } from "zca-js";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { getLiveApi, restoreAccount } from "@/lib/zalo-desk/session-manager";
import { ZaloDeskThreadType } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
    select: { id: true, accountId: true, threadId: true, threadType: true },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  let api = getLiveApi(conversation.accountId);
  if (!api) {
    await restoreAccount(conversation.accountId);
    api = getLiveApi(conversation.accountId);
  }
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);

  const threadType =
    conversation.threadType === ZaloDeskThreadType.GROUP
      ? ThreadType.Group
      : ThreadType.User;
  const destType =
    conversation.threadType === ZaloDeskThreadType.GROUP
      ? DestType.Group
      : DestType.User;
  await api.sendTypingEvent(conversation.threadId, threadType, destType).catch(() => undefined);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
