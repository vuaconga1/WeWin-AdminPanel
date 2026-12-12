import { NextResponse } from "next/server";
import { ThreadType } from "zca-js";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { checkSendRateLimit } from "@/lib/zalo-desk/rate-limit";
import { sendTextBodySchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";
import { ZaloDeskThreadType } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = sendTextBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  const rate = checkSendRateLimit(conversation.accountId);
  if (rate) return jsonError(rate, 429);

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

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await api.sendMessage(
      parsed.data.text,
      conversation.threadId,
      threadType,
    );
    const zaloMsgId =
      result?.message?.msgId != null
        ? String(result.message.msgId)
        : result?.msgId != null
          ? String(result.msgId)
          : null;

    const ownId = api.getOwnId() ?? "self";
    const recorded = await recordOutboundMessage({
      conversationId: conversation.id,
      fromId: ownId,
      fromName: auth.user.fullName || auth.user.username,
      body: parsed.data.text,
      zaloMsgId,
    });

    return NextResponse.json({ ok: true, ...recorded }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "SEND_FAILED";
    return jsonError("SEND_FAILED", 502, { message });
  }
}
