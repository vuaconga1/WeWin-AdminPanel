import { NextResponse } from "next/server";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { ensureLiveApi } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { allowDeskAction, bounded, friendDirectory } from "@/lib/zalo-desk/friend-service";
import { retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";

const schema = z.object({
  uid: z.string().regex(/^\d{1,30}$/),
  includePhone: z.boolean().default(false),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const conv = await prisma.zaloDeskConversation.findUnique({
    where: { id },
    select: {
      accountId: true,
      threadId: true,
      threadType: true,
      account: { select: { label: true, displayName: true, avatarUrl: true } },
    },
  });
  if (!conv) return jsonError("NOT_FOUND", 404);
  const access = await assertAccountAccess(auth.user, conv.accountId);
  if (!access.ok) return jsonError(access.code, access.status);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("INVALID_BODY", 400);
  const api = await ensureLiveApi(conv.accountId);
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);
  const { uid, includePhone } = parsed.data;
  try {
    const contact =
      uid === api.getOwnId()
        ? {
            displayName: conv.account.displayName || conv.account.label,
            avatarUrl: conv.account.avatarUrl,
            phone: null,
          }
        : (await friendDirectory(api)).find((f) => f.id === uid);
    if (!contact) return jsonError("CONTACT_NOT_AVAILABLE", 409);
    const phone = (includePhone && contact.phone) || undefined;
    if (!allowDeskAction(api, "card-" + id + "-" + uid, 1, 15000)) return jsonError("TOO_FAST", 429);
    // sendCard returns the message ID only. Keep the display lookup best-effort.
    const [result, codes] = await Promise.all([
      bounded(api.sendCard(
        { userId: uid, phoneNumber: phone },
        conv.threadId,
        conv.threadType === "GROUP" ? ThreadType.Group : ThreadType.User,
      )),
      withSyncTimeout(api.getQR(uid), 2500).catch(() => null),
    ]);
    const recorded = await recordOutboundMessage({
      conversationId: id,
      fromId: api.getOwnId() || "self",
      fromName: auth.user.fullName || auth.user.username,
      sentByUserId: auth.user.id,
      body: contact.displayName,
      mediaType: "contact",
      mediaUrl: contact.avatarUrl,
      thumbUrl: codes?.[uid],
      zaloMsgId: String(result.msgId),
      meta: { contact: { uid, name: contact.displayName, ...(phone ? { phone } : {}) } },
    });
    return NextResponse.json(recorded, { headers: NO_STORE });
  } catch (error) {
    if (await retireRejectedSession(conv.accountId, api, error))
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    return jsonError("CARD_SEND_UNCONFIRMED", 502);
  }
}
