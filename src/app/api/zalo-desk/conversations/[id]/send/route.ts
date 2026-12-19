import { NextResponse } from "next/server";
import { ThreadType } from "zca-js";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { checkSendRateLimit } from "@/lib/zalo-desk/rate-limit";
import { sendTextBodySchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";
import { ZaloDeskThreadType } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("create");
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

  if (parsed.data.mentions?.length && conversation.threadType !== ZaloDeskThreadType.GROUP) {
    return jsonError("GROUP_ONLY", 400);
  }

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

  let acceptedByZalo = false;
  try {
    const quote = parsed.data.quote
      ? {
          content: parsed.data.quote.body,
          msgType: "webchat",
          propertyExt: undefined,
          uidFrom: parsed.data.quote.fromId,
          msgId: parsed.data.quote.msgId,
          cliMsgId: parsed.data.quote.cliMsgId,
          ts: String(Date.parse(parsed.data.quote.sentAt) || Date.now()),
          ttl: 0,
        }
      : undefined;

    const messagePayload =
      parsed.data.mentions?.length || quote
        ? {
            msg: parsed.data.text,
            ...(parsed.data.mentions?.length
              ? { mentions: parsed.data.mentions }
              : {}),
            ...(quote ? { quote } : {}),
          }
        : parsed.data.text;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await api.sendMessage(
      messagePayload,
      conversation.threadId,
      threadType,
    );
    acceptedByZalo = true;
    const zaloMsgId =
      result?.message?.msgId != null
        ? String(result.message.msgId)
        : result?.msgId != null
          ? String(result.msgId)
          : null;
    const cliMsgIdRaw =
      result?.message?.cliMsgId ??
      result?.cliMsgId ??
      result?.message?.clientId ??
      null;
    const cliMsgId =
      cliMsgIdRaw != null && String(cliMsgIdRaw).trim()
        ? String(cliMsgIdRaw).trim()
        : null;

    const ownId = api.getOwnId() ?? "self";
    const recorded = await recordOutboundMessage({
      conversationId: conversation.id,
      fromId: ownId,
      fromName: auth.user.fullName || auth.user.username,
      sentByUserId: auth.user.id,
      body: parsed.data.text,
      zaloMsgId,
      cliMsgId,
      meta: parsed.data.quote
        ? {
            quote: {
              zaloMsgId: parsed.data.quote.msgId,
              cliMsgId: parsed.data.quote.cliMsgId,
              fromId: parsed.data.quote.fromId,
              body: parsed.data.quote.body,
            },
          }
        : null,
    });

    return NextResponse.json({ ok: true, ...recorded }, { headers: NO_STORE });
  } catch (err) {
    if (acceptedByZalo) {
      console.error("[zalo-desk] could not record accepted text message", err instanceof Error ? err.name : err);
      return NextResponse.json({ ok: true, code: "SENT_AWAITING_SYNC" }, { status: 202, headers: NO_STORE });
    }
    if (await retireRejectedSession(conversation.accountId, api, err)) {
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    }
    const message = err instanceof Error ? err.message : "SEND_FAILED";
    return jsonError("SEND_FAILED", 502, { message });
  }
}
