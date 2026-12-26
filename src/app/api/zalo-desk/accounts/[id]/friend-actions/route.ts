import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { ensureLiveApi } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  allowDeskAction,
  lockFriendAction,
  bounded,
  friendRequests,
  friendDirectory,
  invalidateDirectory,
  readRelation,
  relationship,
  rememberRelation,
} from "@/lib/zalo-desk/friend-service";
import { publishDeskFriendChange } from "@/lib/zalo-desk/realtime";
import { fetchUserProfile } from "@/lib/zalo-desk/profile";
import { retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { toConversationDto } from "@/lib/zalo-desk/store";
import { deskPhoneDigits } from "@/lib/zalo-desk/phone-query";

const uid = z.string().regex(/^\d{1,30}$/);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("find"), phone: z.string().max(30) }),
  z.object({ action: z.literal("requests") }),
  z.object({ action: z.literal("memberRelations"), ids: z.array(uid).min(1).max(200) }),
  z.object({ action: z.literal("profile"), uid }),
  z.object({ action: z.enum(["status", "open", "undo", "accept", "reject"]), uid }),
  z.object({ action: z.literal("invite"), uid, message: z.string().trim().min(1).max(150), hideFeed: z.boolean().optional() }),
]);
const reply = (body: unknown) => NextResponse.json(body, { headers: NO_STORE });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("INVALID_BODY", 400);
  const body = parsed.data;
  const action = body.action;
  const write =
    action === "invite" || action === "open"
      ? "create"
      : ["undo", "accept", "reject"].includes(action)
        ? "update"
        : undefined;
  const auth = await requireZaloDeskApi(write);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);
  if (body.action === "invite" && body.hideFeed) {
    const privacy = await requireZaloDeskApi("update");
    if (!privacy.ok) return privacy.response;
    const allowed = await assertAccountAccess(privacy.user, id);
    if (!allowed.ok) return jsonError(allowed.code, allowed.status);
  }
  const api = await ensureLiveApi(id);
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);
  let release: (() => void) | null = null;
  try {
    if (body.action === "memberRelations") {
      const ids = new Set(body.ids);
      const [friends, invitations] = await Promise.all([friendDirectory(api), friendRequests(api)]);
      const relations: Record<string, string> = {};
      for (const row of friends) if (ids.has(row.id)) relations[row.id] = "friend";
      for (const row of invitations.sent) if (ids.has(row.id)) relations[row.id] = "sent";
      for (const row of invitations.received) if (ids.has(row.id)) relations[row.id] = "received";
      return reply({ relations });
    }
    if (body.action === "profile") {
      const [info, related, conversation] = await Promise.all([
        bounded(api.getUserInfo(body.uid)),
        bounded(api.getRelatedFriendGroup(body.uid)).catch(() => null),
        prisma.zaloDeskConversation.findUnique({
          where: { accountId_threadId: { accountId: id, threadId: body.uid }, threadType: "USER" },
          select: {
            id: true, nickname: true,
            messages: {
              where: { mediaType: "image", mediaUrl: { not: null }, recalled: false },
              orderBy: { sentAt: "desc" }, take: 6,
              select: { id: true, mediaUrl: true },
            },
          },
        }),
      ]);
      const map = info.changed_profiles ?? {};
      const person = map[body.uid] ?? map[body.uid + "_0"] ?? Object.values(map).find(p => String(p.userId) === body.uid);
      return reply({ name: person?.displayName || person?.zaloName, avatar: person?.avatar,
        cover: person?.cover || person?.bgavatar, birthday: person?.sdob || undefined,
        phone: person?.phoneNumber || undefined,
        nickname: conversation?.nickname, conversationId: conversation?.id,
        photos: conversation?.messages.flatMap(m => m.mediaUrl ? [{ id: m.id, url: m.mediaUrl }] : []) ?? [],
        gender: person?.gender === 0 ? "Nam" : person?.gender === 1 ? "Nữ" : undefined,
        commonGroups: related ? (related.groupRelateds?.[body.uid]?.length ?? 0) : null });
    }
    if (body.action === "requests") return reply(await friendRequests(api));
    if (body.action === "find") {
      const phone = deskPhoneDigits(body.phone);
      if (!phone || !/^(0\d{9}|84\d{9})$/.test(phone)) return jsonError("INVALID_PHONE", 400);
      if (!allowDeskAction(api, "lookup", 20, 60000)) return jsonError("TOO_FAST", 429);
      const user = await bounded(api.findUser(phone.replace(/^0/, "84")));
      if (!user?.uid) return jsonError("USER_NOT_FOUND", 404);
      return reply({
        id: String(user.uid),
        name: user.display_name || user.zalo_name,
        avatar: user.avatar,
      });
    }
    if (body.action === "open") {
      const profile = await fetchUserProfile(api, body.uid);
      const row = await prisma.zaloDeskConversation.upsert({
        where: { accountId_threadId: { accountId: id, threadId: body.uid } },
        update: {},
        create: {
          accountId: id,
          threadId: body.uid,
          threadType: "USER",
          title: profile?.displayName || body.uid,
          avatarUrl: profile?.avatarUrl,
          lastPreview: "",
          lastMessageAt: new Date(0),
        },
      });
      return reply({ conversation: toConversationDto(row) });
    }
    if (body.action === "status") return reply({ status: await readRelation(api, body.uid) });
    release = lockFriendAction(api, body.uid);
    if (!release) return jsonError("TOO_FAST", 429);
    const status = await relationship(api, body.uid);
    const required =
      body.action === "invite" ? "available" : body.action === "undo" ? "sent" : "received";
    if (status !== required) {
      rememberRelation(api, body.uid, status);
      return jsonError("RELATION_CHANGED", 409, { status });
    }
    if (
      !allowDeskAction(api, "peer-" + action + body.uid, 1, 30000) ||
      !allowDeskAction(api, "mutate", 12, 60000)
    ) {
      return jsonError("TOO_FAST", 429);
    }
    if (body.action === "invite") await bounded(api.sendFriendRequest(body.message, body.uid));
    if (body.action === "undo") await bounded(api.undoFriendRequest(body.uid));
    if (body.action === "accept") await bounded(api.acceptFriendRequest(body.uid));
    if (body.action === "reject") await bounded(api.rejectFriendRequest(body.uid));
    invalidateDirectory(api);
    const nextStatus =
      body.action === "invite" ? "sent" : body.action === "accept" ? "friend" : "available";
    rememberRelation(api, body.uid, nextStatus);
    publishDeskFriendChange(id);
    console.info("[zalo-desk] friend action", {
      accountId: id,
      operatorId: auth.user.id,
      action,
      target: body.uid,
    });
    let warning: string | undefined;
    if (body.action === "invite" && body.hideFeed) {
      try { await bounded(api.blockViewFeed(true, body.uid)); }
      catch { warning = "Đã gửi lời mời. Zalo chưa xác nhận chặn xem nhật ký."; }
    }
    return reply({ status: nextStatus, warning });
  } catch (error) {
    if (await retireRejectedSession(id, api, error)) return jsonError("ZALO_SESSION_EXPIRED", 409);
    if (body.action === "invite" && error instanceof Error && "code" in error && error.code === 215) {
      rememberRelation(api, body.uid, "restricted");
      return jsonError("FRIEND_RESTRICTED", 409);
    }
    return jsonError(action === "find" ? "LOOKUP_FAILED" : "FRIEND_ACTION_FAILED", 502);
  } finally {
    release?.();
  }
}
