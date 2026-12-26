import { NextResponse } from "next/server";
import { ZaloDeskThreadType } from "@prisma/client";
import { Reactions, ThreadType } from "zca-js";
import { prisma } from "@/lib/db";
import { requireLiveConversation } from "@/lib/zalo-desk/conversation-live";
import { deskAction } from "@/lib/zalo-desk/action-permission";
import { NO_STORE, jsonError, requireZaloDeskApi, scopeDeskAccess } from "@/lib/zalo-desk/http";
import { resolveDeskMessageActionIds } from "@/lib/zalo-desk/message-ids";
import { resolveDeskReactionIds } from "@/lib/zalo-desk/reaction-ids";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";
import { messageActionBodySchema } from "@/lib/zalo-desk/schemas";
import { retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { markDeskMessageRecalled, saveDeskOwnReaction } from "@/lib/zalo-desk/message-sync";
import {
  forwardDeskMediaMessage,
  isDeskForwardMedia,
} from "@/lib/zalo-desk/forward-media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const REACTION_MAP = {
  LIKE: Reactions.LIKE,
  HEART: Reactions.HEART,
  HAHA: Reactions.HAHA,
  WOW: Reactions.WOW,
  CRY: Reactions.CRY,
  ANGRY: Reactions.ANGRY,
} as const;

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
  const parsed = messageActionBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("INVALID_BODY", 400, {
      fields: parsed.error.flatten().fieldErrors,
    });
  }

  const scoped = scopeDeskAccess(auth.user, deskAction(parsed.data.action));
  if (!scoped.ok) return scoped.response;
  const live = await requireLiveConversation(scoped.user, id);
  if (!live.ok) return jsonError(live.code, live.status);

  const { conversation, api, threadType } = live;
  const action = parsed.data;

  try {
    if (action.action === "react" || action.action === "checkReaction") {
      const ids = await resolveDeskReactionIds(api, {
        accountId: conversation.accountId,
        conversationId: conversation.id, messageId: action.messageId,
        threadId: conversation.threadId, threadType,
      });
      if (action.action === "checkReaction") {
        if (!ids.ok && ids.code === "MESSAGE_NOT_FOUND") return jsonError(ids.code, 404);
        return NextResponse.json({ ok: true, available: ids.ok }, { headers: NO_STORE });
      }
      if (!ids.ok) {
        if (ids.code === "MESSAGE_NOT_FOUND") return jsonError(ids.code, 404);
        return jsonError(ids.code, 409, {
          message: "Desk chưa tìm được đủ mã gốc của tin này. Bạn có thể thả cảm xúc trực tiếp trên Zalo.",
        });
      }
      const result = await withSyncTimeout(api.addReaction(REACTION_MAP[action.icon], {
        data: { msgId: ids.msgId, cliMsgId: ids.cliMsgId },
        threadId: conversation.threadId,
        type: threadType,
      }), 8000);
      if (!Array.isArray(result?.msgIds) || !result.msgIds.some((id) => /^[1-9]\d*$/.test(String(id)))) {
        return jsonError("REACTION_NOT_CONFIRMED", 502, {
          message: "Zalo chưa xác nhận đã thả cảm xúc cho tin nhắn này.",
        });
      }
      const ownId = api.getOwnId();
      if (ownId) {
        await saveDeskOwnReaction(
          action.messageId,
          ownId,
          auth.user.fullName || auth.user.username,
          action.icon,
        );
      }
      return NextResponse.json({ ok: true, icon: action.icon }, { headers: NO_STORE });
    }

    const ids = await resolveDeskMessageActionIds({
      conversationId: conversation.id,
      messageId: action.messageId,
      msgId: action.msgId,
      cliMsgId: action.cliMsgId,
    });
    if (!ids.ok) {
      if (ids.code === "MESSAGE_NOT_FOUND") return jsonError(ids.code, 404);
      if (action.action !== "forward") {
        return jsonError(ids.code, 409, {
          message: "Tin nhắn chưa có mã gốc từ Zalo để thực hiện thao tác này.",
        });
      }
    }

    switch (action.action) {
      case "delete": {
        if (!ids.ok) return jsonError("MISSING_ZALO_MSG_ID", 409);
        await api.deleteMessage(
          {
            data: {
              cliMsgId: ids.cliMsgId,
              msgId: ids.msgId,
              uidFrom: action.fromId || ids.fromId,
            },
            threadId: conversation.threadId,
            type: threadType,
          },
          action.onlyMe,
        );
        await prisma.zaloDeskMessage.delete({ where: { id: action.messageId } });
        return NextResponse.json(
          { ok: true, removedMessageId: action.messageId },
          { headers: NO_STORE },
        );
      }
      case "undo": {
        if (!ids.ok) return jsonError("MISSING_ZALO_MSG_ID", 409);
        await api.undo(
          { msgId: ids.msgId, cliMsgId: ids.cliMsgId },
          conversation.threadId,
          threadType,
        );
        await markDeskMessageRecalled(action.messageId);
        return NextResponse.json(
          { ok: true, recalledMessageId: action.messageId },
          { headers: NO_STORE },
        );
      }
      case "pin": {
        if (!ids.ok) return jsonError("MISSING_ZALO_MSG_ID", 409);
        if (conversation.threadType !== ZaloDeskThreadType.USER) {
          return jsonError("USER_THREAD_ONLY", 400);
        }
        await api.pinFriendMessage(conversation.threadId, {
          type: 2,
          color: -16777216,
          emoji: "",
          startTime: -1,
          duration: -1,
          params: {
            senderUid: action.fromId || ids.fromId,
            senderName: action.fromName.slice(0, 120),
            client_msg_id: ids.cliMsgId,
            global_msg_id: ids.msgId,
            msg_type: 1,
            title: action.body.slice(0, 200),
          },
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      case "forward": {
        const targets = await prisma.zaloDeskConversation.findMany({
          where: {
            id: { in: action.targetConversationIds },
            accountId: conversation.accountId,
          },
          select: { id: true, threadId: true, threadType: true },
          take: 20,
        });
        if (targets.length === 0) return jsonError("NO_TARGETS", 400);

        const source = await prisma.zaloDeskMessage.findFirst({
          where: { id: action.messageId, conversationId: conversation.id },
          select: { body: true, mediaType: true, mediaUrl: true },
        });
        if (!source) return jsonError("MESSAGE_NOT_FOUND", 404);

        const text = action.body.slice(0, 4000);
        const results: { type: string; success: number; fail: number }[] = [];

        if (isDeskForwardMedia(source.mediaType, source.body)) {
          if (!source.mediaUrl) {
            return jsonError("MEDIA_UNAVAILABLE", 409, {
              message: "Desk chưa lấy được ảnh hoặc tệp gốc để chuyển tiếp.",
            });
          }
          const forwarded = await forwardDeskMediaMessage({
            api,
            mediaType: source.mediaType,
            mediaUrl: source.mediaUrl,
            body: source.body,
            targets,
          });
          if (forwarded.success === 0) {
            return jsonError("FORWARD_FAILED", 502, {
              message: "Không chuyển tiếp được ảnh hoặc tệp.",
            });
          }
          results.push({ type: "MEDIA", ...forwarded });
          return NextResponse.json(
            { ok: true, results, targetCount: targets.length },
            { headers: NO_STORE },
          );
        }

        if (ids.ok) {
          const byType = new Map<ThreadType, string[]>();
          for (const t of targets) {
            const type =
              t.threadType === ZaloDeskThreadType.GROUP
                ? ThreadType.Group
                : ThreadType.User;
            const list = byType.get(type) ?? [];
            list.push(t.threadId);
            byType.set(type, list);
          }
          const payload = {
            message: text,
            reference: {
              id: ids.msgId,
              ts: Date.parse(action.sentAt) || Date.now(),
              logSrcType: 1,
              fwLvl: 1,
            },
          };
          for (const [type, threadIds] of byType) {
            const res = await api.forwardMessage(payload, threadIds, type);
            results.push({
              type: type === ThreadType.Group ? "GROUP" : "USER",
              success: res.success?.length ?? 0,
              fail: res.fail?.length ?? 0,
            });
          }
        } else {
          // Phone-sync text without global id: re-send as plain message.
          let success = 0;
          let fail = 0;
          for (const t of targets) {
            try {
              const type =
                t.threadType === ZaloDeskThreadType.GROUP
                  ? ThreadType.Group
                  : ThreadType.User;
              await api.sendMessage(text, t.threadId, type);
              success += 1;
            } catch {
              fail += 1;
            }
          }
          results.push({ type: "PLAIN", success, fail });
        }

        return NextResponse.json(
          { ok: true, results, targetCount: targets.length },
          { headers: NO_STORE },
        );
      }
      default:
        return jsonError("UNKNOWN_ACTION", 400);
    }
  } catch (err) {
    if (action.action === "react" || action.action === "checkReaction") {
      if (await retireRejectedSession(conversation.accountId, api, err)) {
        return jsonError("ZALO_SESSION_EXPIRED", 409);
      }
      return jsonError("REACTION_FAILED", 502, {
        message: "Không nhận được xác nhận thả cảm xúc từ Zalo.",
      });
    }
    const message = err instanceof Error ? err.message : "ACTION_FAILED";
    return jsonError("ACTION_FAILED", 502, {
      message,
      action: action.action,
    });
  }
}
