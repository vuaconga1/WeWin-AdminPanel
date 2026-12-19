import { NextResponse } from "next/server";
import { ThreadType } from "zca-js";
import { ZaloDeskThreadType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { stickerCdnUrl } from "@/lib/zalo-desk/media-parse";
import { checkSendRateLimit } from "@/lib/zalo-desk/rate-limit";
import { sendStickerBodySchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  const rate = checkSendRateLimit(conversation.accountId);
  if (rate) return jsonError(rate, 429);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = sendStickerBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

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
    const result = await api.sendSticker(
      {
        id: parsed.data.id,
        cateId: parsed.data.cateId,
        type: parsed.data.type,
      },
      conversation.threadId,
      threadType,
    );

    let mediaUrl = stickerCdnUrl(parsed.data.id);
    try {
      const details = await api.getStickersDetail(parsed.data.id);
      const detail = details?.[0];
      const better =
        (detail?.stickerWebpUrl || detail?.stickerUrl || "").trim() || null;
      if (better) mediaUrl = better;
    } catch {
      /* CDN fallback */
    }

    const ownId = api.getOwnId() ?? "self";
    const recorded = await recordOutboundMessage({
      conversationId: conversation.id,
      fromId: ownId,
      fromName: auth.user.fullName || auth.user.username,
      sentByUserId: auth.user.id,
      body: "[Sticker]",
      mediaType: "sticker",
      mediaUrl,
      zaloMsgId: result?.msgId != null ? String(result.msgId) : null,
    });

    return NextResponse.json({ ok: true, ...recorded }, { headers: NO_STORE });
  } catch (err) {
    if (await retireRejectedSession(conversation.accountId, api, err)) {
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    }
    const message = err instanceof Error ? err.message : "SEND_STICKER_FAILED";
    return jsonError("SEND_STICKER_FAILED", 502, { message });
  }
}
