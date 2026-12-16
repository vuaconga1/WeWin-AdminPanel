import { ZaloDeskThreadType } from "@prisma/client";
import { splitDeskFileBody } from "@/lib/zalo-desk/message-body";
import { jsonResponse } from "@/lib/server-timing";
import { groupBoard } from "@/lib/zalo-desk/group-board";
import { BoardType } from "zca-js";
import { groupAttachments } from "@/lib/zalo-desk/media-store";
import { prisma } from "@/lib/db";
import {
  ensureLiveApi,
  loadConversationForDesk,
  toZaloThreadType,
} from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  enrichDeskConversationProfile,
  fetchGroupDetail,
  fetchUserProfile,
  type DeskGroupSettings,
  type DeskProfile,
} from "@/lib/zalo-desk/profile";
import { toConversationDto } from "@/lib/zalo-desk/store";
import { fetchThreadPrefs } from "@/lib/zalo-desk/thread-prefs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

function extractLinks(
  rows: Array<{ id: string; body: string; sentAt: Date }>,
): Array<{ id: string; url: string; title: string; sentAt: string }> {
  const out: Array<{ id: string; url: string; title: string; sentAt: string }> =
    [];
  const seen = new Set<string>();
  for (const row of rows) {
    const matches = row.body.match(URL_RE) ?? [];
    for (const raw of matches) {
      const url = raw.replace(/[),.;]+$/g, "");
      if (!url || seen.has(url)) continue;
      seen.add(url);
      let host = url;
      try {
        host = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        /* keep raw */
      }
      out.push({
        id: `${row.id}:${out.length}`,
        url,
        title: host,
        sentAt: row.sentAt.toISOString(),
      });
      if (out.length >= 20) return out;
    }
  }
  return out;
}

function formatRelDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayDiff = Math.round(
    (startToday.getTime() - startMsg.getTime()) / 86_400_000,
  );
  if (dayDiff === 0) return "Hôm nay";
  if (dayDiff === 1) return "Hôm qua";
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

type MemberRow = DeskProfile & {
  role: "owner" | "admin" | "member";
  isSelf: boolean;
};

export async function GET(_request: Request, ctx: Ctx) {
  const started = performance.now();
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const loaded = await loadConversationForDesk(auth.user, id);
  if (!loaded.ok) return jsonError(loaded.code, loaded.status);

  const conversation = loaded.conversation;
  const api = await ensureLiveApi(conversation.accountId);
  const threadType = toZaloThreadType(conversation.threadType);
  const store = api && conversation.threadType === ZaloDeskThreadType.GROUP
    ? groupAttachments(api, conversation.threadId) : [];

  let title = conversation.title;
  let avatarUrl = conversation.avatarUrl;
  let memberCount: number | null = null;
  let members: MemberRow[] = [];
  let peer: DeskProfile | null = null;
  let creatorId: string | null = null;
  let adminIds: string[] = [];
  let settings: DeskGroupSettings | null = null;
  let hasMoreMembers = false;
  let ownId: string | null = api?.getOwnId() ? String(api.getOwnId()) : null;
  let prefs = {
    muted: false,
    pinned: false,
    hidden: false,
    autoDeleteTtl: 0,
  };
  let boardCounts = { reminders: 0, notes: 0, pins: 0, polls: 0, board: 0 };
  let relatedGroupCount: number | null = null;

  if (api && conversation.threadType === ZaloDeskThreadType.GROUP) {
    const [detail, threadPrefs, boardRes, reminderRes] = await Promise.all([
      fetchGroupDetail(api, conversation.threadId, { memberLimit: 40 }),
      fetchThreadPrefs(api, conversation.threadId, threadType),
      groupBoard(api, conversation.threadId).catch(() => null),
      api
        .getListReminder(
          { page: 1, count: 30 },
          conversation.threadId,
          threadType,
        )
        .catch(() => null),
    ]);
    prefs = threadPrefs;

    if (detail) {
      if (detail.displayName) title = detail.displayName.slice(0, 120);
      if (detail.avatarUrl) avatarUrl = detail.avatarUrl;
      memberCount = detail.memberCount;
      creatorId = detail.creatorId;
      adminIds = detail.adminIds;
      settings = detail.settings;
      hasMoreMembers = detail.hasMoreMembers;
      ownId = detail.ownId ?? ownId;
      members = detail.members.map((m) => ({
        ...m,
        role:
          detail.creatorId && m.id === detail.creatorId
            ? ("owner" as const)
            : detail.adminIds.includes(m.id)
              ? ("admin" as const)
              : ("member" as const),
        isSelf: ownId != null && m.id === ownId,
      }));
      if (
        title !== conversation.title ||
        (avatarUrl && avatarUrl !== conversation.avatarUrl)
      ) {
        const updated = await prisma.zaloDeskConversation.update({
          where: { id: conversation.id },
          data: {
            ...(title !== conversation.title ? { title } : {}),
            ...(avatarUrl && avatarUrl !== conversation.avatarUrl
              ? { avatarUrl }
              : {}),
          },
        });
        Object.assign(conversation, updated);
      }
    } else {
      void enrichDeskConversationProfile(api, conversation.id);
    }

    const notes =
      boardRes?.items?.filter((i) => i.boardType === BoardType.Note).length ?? 0;
    const pins =
      boardRes?.items?.filter((i) => i.boardType === BoardType.PinnedMessage)
        .length ?? 0;
    const polls =
      boardRes?.items?.filter((i) => i.boardType === BoardType.Poll).length ?? 0;
    const reminders = Array.isArray(reminderRes) ? reminderRes.length : 0;
    boardCounts = {
      reminders,
      notes,
      pins,
      polls,
      board: notes + pins + polls,
    };
  } else if (api && conversation.threadType === ZaloDeskThreadType.USER) {
    const [profile, threadPrefs, reminderRes, relatedRes] = await Promise.all([
      fetchUserProfile(api, conversation.threadId),
      fetchThreadPrefs(api, conversation.threadId, threadType),
      api
        .getListReminder(
          { page: 1, count: 30 },
          conversation.threadId,
          threadType,
        )
        .catch(() => null),
      api.getRelatedFriendGroup(conversation.threadId).catch(() => null),
    ]);
    prefs = threadPrefs;
    boardCounts.reminders = Array.isArray(reminderRes) ? reminderRes.length : 0;
    const related =
      relatedRes?.groupRelateds?.[conversation.threadId] ??
      Object.values(relatedRes?.groupRelateds ?? {}).flat();
    relatedGroupCount = related.length;

    peer = {
      id: conversation.threadId,
      displayName:
        profile?.displayName ||
        (conversation.title !== conversation.threadId
          ? conversation.title
          : conversation.threadId),
      avatarUrl: profile?.avatarUrl || conversation.avatarUrl,
    };
    if (profile?.displayName) title = profile.displayName.slice(0, 120);
    if (profile?.avatarUrl) avatarUrl = profile.avatarUrl;
    if (
      title !== conversation.title ||
      (avatarUrl && avatarUrl !== conversation.avatarUrl)
    ) {
      const updated = await prisma.zaloDeskConversation.update({
        where: { id: conversation.id },
        data: {
          ...(title !== conversation.title ? { title } : {}),
          ...(avatarUrl && avatarUrl !== conversation.avatarUrl
            ? { avatarUrl }
            : {}),
        },
      });
      Object.assign(conversation, updated);
    }
  } else if (conversation.threadType === ZaloDeskThreadType.USER) {
    peer = {
      id: conversation.threadId,
      displayName: conversation.title,
      avatarUrl: conversation.avatarUrl,
    };
  }

  const memberAvatarSample = members
    .map((m) => m.avatarUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 4);

  const mediaRows = await prisma.zaloDeskMessage.findMany({
    where: {
      conversationId: id,
      mediaType: { in: ["image", "gif", "video"] },
      mediaUrl: { not: null },
    },
    orderBy: { sentAt: "desc" },
    take: 24,
    select: {
      id: true,
      mediaUrl: true,
      mediaType: true,
      sentAt: true,
      body: true,
    },
  });

  const fileRows = await prisma.zaloDeskMessage.findMany({
    where: {
      conversationId: id,
      OR: [{ mediaType: "file" }, { body: { startsWith: "[File]" } }],
    },
    orderBy: { sentAt: "desc" },
    take: 20,
    select: {
      id: true,
      body: true,
      mediaUrl: true,
      mediaType: true,
      sentAt: true,
    },
  });

  const linkSource = await prisma.zaloDeskMessage.findMany({
    where: {
      conversationId: id,
      body: { contains: "http" },
    },
    orderBy: { sentAt: "desc" },
    take: 80,
    select: { id: true, body: true, sentAt: true },
  });

  const media = mediaRows.map((m) => ({
    id: m.id,
    url: m.mediaUrl as string,
    mediaType: m.mediaType as string,
    sentAt: m.sentAt.toISOString(),
  }));

  const files = fileRows.map((f) => ({
    id: f.id,
    name: splitDeskFileBody(f.body).name.slice(0, 160),
    url: f.mediaUrl,
    sentAt: f.sentAt.toISOString(),
    sentAtLabel: formatRelDay(f.sentAt.toISOString()),
  }));

  const links = extractLinks(linkSource).map((l) => ({
    ...l,
    sentAtLabel: formatRelDay(l.sentAt),
  }));

  for (const item of (await store).reverse()) {
    const { url, title, mediaType } = item;
    if (!url) continue;
    const sentAt = item.sentAt?.toISOString() ?? "";
    const meta = { id: "store:" + item.id, url, sentAt, sentAtLabel: sentAt ? formatRelDay(sentAt) : "" };
    if (mediaType === "link") {
      const existing = links.find(l => l.url === url);
      if (existing && title) existing.title = title;
      if (!existing) links.unshift({ ...meta, title: title || new URL(url).hostname });
    } else if (mediaType === "file") {
      if (!files.some(f => f.url === url)) files.unshift({ ...meta, name: title || "Tệp" });
    } else if (!media.some(m => m.url === url)) {
      media.unshift({ ...meta, mediaType });
    }
  }
  for (const list of [media, files, links]) list.sort((a, b) => b.sentAt.localeCompare(a.sentAt));

  const isAdmin =
    ownId != null &&
    (ownId === creatorId || adminIds.includes(ownId));
  const isOwner = ownId != null && ownId === creatorId;

  return jsonResponse(
    {
      ok: true,
      conversation: {
        ...toConversationDto({
          ...conversation,
          title,
          avatarUrl,
        }),
        pinned: prefs.pinned,
        memberAvatarSample:
          memberAvatarSample.length > 0 ? memberAvatarSample : undefined,
      },
      threadType: conversation.threadType,
      memberCount:
        memberCount ??
        (conversation.threadType === ZaloDeskThreadType.GROUP
          ? members.length || null
          : null),
      members,
      memberAvatarSample,
      hasMoreMembers,
      creatorId,
      adminIds,
      ownId,
      isAdmin,
      isOwner,
      settings,
      prefs,
      boardCounts,
      relatedGroupCount,
      peer,
      media: media.slice(0, 24),
      files: files.slice(0, 20),
      links: links.slice(0, 20),
      online: Boolean(api),
    },
    started,
    { headers: NO_STORE },
  );
}
