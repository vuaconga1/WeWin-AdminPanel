import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLiveConversation } from "@/lib/zalo-desk/conversation-live";
import { bounded } from "@/lib/zalo-desk/friend-service";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { parseDeskMessageMeta } from "@/lib/zalo-desk/message-meta";
import { retireRejectedSession } from "@/lib/zalo-desk/session-manager";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const messageId = new URL(request.url).searchParams.get("messageId");
  if (!messageId || messageId.length > 128) return jsonError("INVALID_MESSAGE_ID", 400);
  const live = await requireLiveConversation(auth.user, id);
  if (!live.ok) return jsonError(live.code, live.status);
  const message = await prisma.zaloDeskMessage.findUnique({
    where: { id: messageId, conversationId: id, mediaType: "contact", recalled: false },
    select: { meta: true },
  });
  const uid = parseDeskMessageMeta(message?.meta)?.contact?.uid;
  if (!uid || !/^\d{1,30}$/.test(uid)) return jsonError("CONTACT_NOT_AVAILABLE", 404);
  try {
    const codes = await bounded(live.api.getQR(uid));
    const url = new URL(codes[uid]);
    if (url.protocol !== "https:" || url.username || url.password) return jsonError("QR_UNAVAILABLE", 502);
    return NextResponse.redirect(url, { status: 307, headers: NO_STORE });
  } catch (error) {
    if (await retireRejectedSession(live.conversation.accountId, live.api, error)) return jsonError("ZALO_SESSION_EXPIRED", 409);
    return jsonError("QR_UNAVAILABLE", 502);
  }
}
