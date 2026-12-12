import { NextResponse } from "next/server";
import { BoardType, ThreadType } from "zca-js";
import { ZaloDeskThreadType } from "@prisma/client";
import { requireLiveConversation } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function formatTime(ts: number | undefined): string {
  if (!ts || Number.isNaN(ts)) return "";
  return new Date(ts).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const live = await requireLiveConversation(auth.user, id);
  if (!live.ok) return jsonError(live.code, live.status);

  const { conversation, api, threadType } = live;
  const isGroup = conversation.threadType === ZaloDeskThreadType.GROUP;

  const remindersPromise = api
    .getListReminder({ page: 1, count: 30 }, conversation.threadId, threadType)
    .catch(() => []);

  const boardPromise = isGroup
    ? api
        .getListBoard({ page: 1, count: 40 }, conversation.threadId)
        .catch(() => ({ items: [], count: 0 }))
    : Promise.resolve({ items: [], count: 0 });

  const relatedPromise =
    !isGroup
      ? api
          .getRelatedFriendGroup(conversation.threadId)
          .catch(() => ({ groupRelateds: {} as Record<string, string[]> }))
      : Promise.resolve({ groupRelateds: {} as Record<string, string[]> });

  const [remindersRaw, boardRaw, relatedRaw] = await Promise.all([
    remindersPromise,
    boardPromise,
    relatedPromise,
  ]);

  const reminders = (Array.isArray(remindersRaw) ? remindersRaw : []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (r: any) => ({
      id: String(r.id || r.reminderId || ""),
      title: String(r.params?.title || "").trim() || "Nhắc hẹn",
      emoji: String(r.emoji || "⏰"),
      startTime: Number(r.startTime || 0),
      startTimeLabel: formatTime(Number(r.startTime || 0)),
      repeat: Number(r.repeat || 0),
      creatorId: String(r.creatorId || r.creatorUid || ""),
    }),
  );

  const notes: Array<{
    id: string;
    title: string;
    creatorId: string;
    createTimeLabel: string;
  }> = [];
  const pins: Array<{
    id: string;
    title: string;
    creatorId: string;
    createTimeLabel: string;
  }> = [];
  const polls: Array<{
    id: number;
    question: string;
    closed: boolean;
    numVote: number;
    options: Array<{
      optionId: number;
      content: string;
      votes: number;
      voted: boolean;
    }>;
    allowMultiChoices: boolean;
  }> = [];

  for (const item of boardRaw.items ?? []) {
    if (item.boardType === BoardType.Note) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = item.data as any;
      notes.push({
        id: String(d.id || ""),
        title: String(d.params?.title || "").trim() || "Ghi chú",
        creatorId: String(d.creatorId || ""),
        createTimeLabel: formatTime(Number(d.createTime || 0)),
      });
    } else if (item.boardType === BoardType.PinnedMessage) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = item.data as any;
      const title =
        String(d.params?.title || d.params?.msg || "").trim() ||
        "Tin nhắn đã ghim";
      pins.push({
        id: String(d.id || ""),
        title,
        creatorId: String(d.creatorId || ""),
        createTimeLabel: formatTime(Number(d.createTime || 0)),
      });
    } else if (item.boardType === BoardType.Poll) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = item.data as any;
      polls.push({
        id: Number(d.poll_id),
        question: String(d.question || "").trim() || "Bình chọn",
        closed: Boolean(d.closed),
        numVote: Number(d.num_vote || 0),
        allowMultiChoices: Boolean(d.allow_multi_choices),
        options: (Array.isArray(d.options) ? d.options : []).map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (o: any) => ({
            optionId: Number(o.option_id),
            content: String(o.content || ""),
            votes: Number(o.votes || 0),
            voted: Boolean(o.voted),
          }),
        ),
      });
    }
  }

  const relatedGroupIds =
    relatedRaw.groupRelateds?.[conversation.threadId] ??
    Object.values(relatedRaw.groupRelateds ?? {}).flat();

  // Enrich related group names when possible (soft, capped).
  const relatedGroups: Array<{ id: string; name: string; avatarUrl: string | null }> =
    [];
  if (relatedGroupIds.length > 0 && threadType === ThreadType.User) {
    const unique = [...new Set(relatedGroupIds.map(String))].slice(0, 20);
    try {
      const info = await api.getGroupInfo(unique);
      for (const gid of unique) {
        const g = info?.gridInfoMap?.[gid];
        relatedGroups.push({
          id: gid,
          name: String(g?.name || gid).slice(0, 120),
          avatarUrl: String(g?.fullAvt || g?.avt || "").trim() || null,
        });
      }
    } catch {
      for (const gid of unique) {
        relatedGroups.push({ id: gid, name: gid, avatarUrl: null });
      }
    }
  }

  return NextResponse.json(
    {
      ok: true,
      reminders,
      notes,
      pins,
      polls,
      relatedGroups,
      counts: {
        reminders: reminders.length,
        notes: notes.length,
        pins: pins.length,
        polls: polls.length,
        board: notes.length + pins.length + polls.length,
      },
    },
    { headers: NO_STORE },
  );
}
