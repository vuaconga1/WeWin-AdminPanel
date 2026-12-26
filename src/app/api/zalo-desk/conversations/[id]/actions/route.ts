import { toDeskPoll, voteInGroup } from "@/lib/zalo-desk/group-board";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";
import { NextResponse } from "next/server";
import { ZaloDeskThreadType } from "@prisma/client";
import {
  ChatTTL,
  MuteAction,
  MuteDuration,
  ReminderRepeatMode,
} from "zca-js";
import { prisma } from "@/lib/db";
import { loadConversationForDesk, requireLiveConversation } from "@/lib/zalo-desk/conversation-live";
import { saveDeskAlias } from "@/lib/zalo-desk/alias-sync";
import { deskAction } from "@/lib/zalo-desk/action-permission";
import { NO_STORE, jsonError, requireZaloDeskApi, scopeDeskAccess } from "@/lib/zalo-desk/http";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import { conversationActionBodySchema } from "@/lib/zalo-desk/schemas";
import { toConversationDto } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const TTL_MAP: Record<number, ChatTTL> = {
  0: ChatTTL.NO_DELETE,
  86_400_000: ChatTTL.ONE_DAY,
  604_800_000: ChatTTL.SEVEN_DAYS,
  1_209_600_000: ChatTTL.FOURTEEN_DAYS,
};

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
  const parsed = conversationActionBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("INVALID_BODY", 400, {
      fields: parsed.error.flatten().fieldErrors,
    });
  }

  const scoped = scopeDeskAccess(auth.user, deskAction(parsed.data.action));
  if (!scoped.ok) return scoped.response;
  const action = parsed.data;

  try {
    if (action.action === "setUnresolved") {
      const loaded = await loadConversationForDesk(scoped.user, id);
      if (!loaded.ok) return jsonError(loaded.code, loaded.status);
      const row = await prisma.zaloDeskConversation.update({
        where: { id, accountId: loaded.conversation.accountId },
        data: { unresolved: action.unresolved },
      });
      const conversation = toConversationDto(row);
      publishDeskConversationUpsert(conversation);
      return NextResponse.json({ ok: true, conversation }, { headers: NO_STORE });
    }
    const live = await requireLiveConversation(scoped.user, id);
    if (!live.ok) return jsonError(live.code, live.status);
    const { conversation, api, threadType } = live;
    const isGroup = conversation.threadType === ZaloDeskThreadType.GROUP;
    switch (action.action) {
      case "setNickname": {
        if (isGroup) return jsonError("DIRECT_CHAT_ONLY", 400);
        const dto = await saveDeskAlias(api, conversation, action.nickname || null);
        return NextResponse.json({ ok: true, conversation: dto }, { headers: NO_STORE });
      }
      case "mute": {
        await api.setMute(
          {
            action: action.muted ? MuteAction.MUTE : MuteAction.UNMUTE,
            duration: MuteDuration.FOREVER,
          },
          conversation.threadId,
          threadType,
        );
        return NextResponse.json(
          { ok: true, muted: action.muted },
          { headers: NO_STORE },
        );
      }
      case "pin": {
        await api.setPinnedConversations(
          action.pinned,
          conversation.threadId,
          threadType,
        );
        return NextResponse.json(
          { ok: true, pinned: action.pinned },
          { headers: NO_STORE },
        );
      }
      case "hide": {
        await api.setHiddenConversations(
          action.hidden,
          conversation.threadId,
          threadType,
        );
        return NextResponse.json(
          { ok: true, hidden: action.hidden },
          { headers: NO_STORE },
        );
      }
      case "autoDelete": {
        const ttl = TTL_MAP[action.ttl] ?? ChatTTL.NO_DELETE;
        await api.updateAutoDeleteChat(ttl, conversation.threadId, threadType);
        return NextResponse.json(
          { ok: true, autoDeleteTtl: action.ttl },
          { headers: NO_STORE },
        );
      }
      case "addMembers": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        const result = await api.addUserToGroup(
          action.memberIds,
          conversation.threadId,
        );
        return NextResponse.json(
          { ok: true, errorMembers: result?.errorMembers ?? [] },
          { headers: NO_STORE },
        );
      }
      case "removeMembers": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        const result = await api.removeUserFromGroup(
          action.memberIds,
          conversation.threadId,
        );
        return NextResponse.json(
          { ok: true, errorMembers: result?.errorMembers ?? [] },
          { headers: NO_STORE },
        );
      }
      case "changeName": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.changeGroupName(action.name, conversation.threadId);
        const updated = await prisma.zaloDeskConversation.update({
          where: { id: conversation.id },
          data: { title: action.name.slice(0, 120) },
        });
        const dto = toConversationDto(updated);
        publishDeskConversationUpsert(dto);
        return NextResponse.json(
          { ok: true, conversation: dto },
          { headers: NO_STORE },
        );
      }
      case "updateSettings": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.updateGroupSettings(action.settings, conversation.threadId);
        return NextResponse.json(
          { ok: true, settings: action.settings },
          { headers: NO_STORE },
        );
      }
      case "addDeputy": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.addGroupDeputy(action.memberId, conversation.threadId);
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      case "removeDeputy": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.removeGroupDeputy(action.memberId, conversation.threadId);
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      case "leave": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.leaveGroup(conversation.threadId, action.silent);
        await prisma.zaloDeskConversation.delete({
          where: { id: conversation.id },
        });
        return NextResponse.json(
          { ok: true, removedConversationId: conversation.id },
          { headers: NO_STORE },
        );
      }
      case "disperse": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        await api.disperseGroup(conversation.threadId);
        await prisma.zaloDeskConversation.delete({
          where: { id: conversation.id },
        });
        return NextResponse.json(
          { ok: true, removedConversationId: conversation.id },
          { headers: NO_STORE },
        );
      }
      case "createReminder": {
        const repeat =
          action.repeat === 1
            ? ReminderRepeatMode.Daily
            : action.repeat === 2
              ? ReminderRepeatMode.Weekly
              : action.repeat === 3
                ? ReminderRepeatMode.Monthly
                : ReminderRepeatMode.None;
        const reminder = await api.createReminder(
          {
            title: action.title,
            emoji: action.emoji,
            startTime: action.startTime ?? Date.now() + 3_600_000,
            repeat,
          },
          conversation.threadId,
          threadType,
        );
        return NextResponse.json({ ok: true, reminder }, { headers: NO_STORE });
      }
      case "removeReminder": {
        await api.removeReminder(
          action.reminderId,
          conversation.threadId,
          threadType,
        );
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      case "createNote": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        const note = await api.createNote(
          { title: action.title, pinAct: action.pinAct },
          conversation.threadId,
        );
        return NextResponse.json({ ok: true, note }, { headers: NO_STORE });
      }
      case "createPoll": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        const poll = await withSyncTimeout(api.createPoll(
          {
            question: action.question,
            options: action.options,
            allowMultiChoices: action.allowMultiChoices,
            expiredTime: action.expiredTime,
          },
          conversation.threadId,
        ), 8000);
        return NextResponse.json({ ok: true, poll: toDeskPoll(poll) }, { headers: NO_STORE });
      }
      case "votePoll": {
        if (!isGroup) return jsonError("GROUP_ONLY", 400);
        const result = await voteInGroup(api, conversation.threadId, action.pollId, action.optionIds);
        if (!result) return jsonError("POLL_UNAVAILABLE", 409);
        return NextResponse.json({ ok: true, poll: result.poll }, { headers: NO_STORE });
      }
      case "createGroup": {
        const members = [
          ...new Set(
            [
              ...(isGroup ? [] : [conversation.threadId]),
              ...action.memberIds,
            ].filter(Boolean),
          ),
        ];
        if (members.length < 1) return jsonError("NEED_MEMBERS", 400);
        const created = await api.createGroup({
          name: action.name,
          members,
        });
        const groupId = String(created.groupId || "").trim();
        if (!groupId) return jsonError("CREATE_GROUP_FAILED", 502);

        const title = (
          action.name?.trim() || `Nhóm (${members.length + 1})`
        ).slice(0, 120);
        const now = new Date();
        const row = await prisma.zaloDeskConversation.upsert({
          where: {
            accountId_threadId: {
              accountId: conversation.accountId,
              threadId: groupId,
            },
          },
          create: {
            accountId: conversation.accountId,
            threadId: groupId,
            threadType: ZaloDeskThreadType.GROUP,
            title,
            lastMessageAt: now,
            lastPreview: "Nhóm mới tạo",
            unreadCount: 0,
          },
          update: {
            title,
            lastMessageAt: now,
            lastPreview: "Nhóm mới tạo",
            lastPreviewAuthor: null,
          },
        });
        const dto = toConversationDto(row);
        publishDeskConversationUpsert(dto);
        return NextResponse.json(
          {
            ok: true,
            conversation: dto,
            errorMembers: created.errorMembers ?? [],
          },
          { headers: NO_STORE },
        );
      }
      default:
        return jsonError("UNKNOWN_ACTION", 400);
    }
  } catch (err) {
    if (action.action === "setNickname") {
      console.error("[zalo-desk] could not save conversation nickname", err instanceof Error ? err.name : err);
      return jsonError("NICKNAME_SAVE_FAILED", 502, {
        message: "Chưa lưu được tên gợi nhớ. Vui lòng thử lại.",
      });
    }
    const message = err instanceof Error ? err.message : "ACTION_FAILED";
    return jsonError("ACTION_FAILED", 502, {
      message,
      action: action.action,
    });
  }
}
