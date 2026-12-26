"use client";

import { FriendButton, FriendContext, requestJson } from "./desk-friends";

import { deskAction } from "@/lib/zalo-desk/action-permission";
import type { WriteAction } from "@/lib/page-access";

import { DeskPollCard, type PollControls } from "./desk-poll";
import type { DeskPoll } from "@/lib/zalo-desk/polls";
import { DeskMediaGrid, type MediaPreview } from "./desk-media";
import { splitDeskFileBody } from "@/lib/zalo-desk/message-body";
import {
  ArrowLeft,
  Bell,
  BellOff,
  ChevronDown,
  ChevronRight,
  Clock3,
  EyeOff,
  FileText,
  Link2,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Settings2,
  Search,
  StickyNote,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DeskThreadAvatar } from "@/components/zalo-desk/desk-thread-avatar";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import type { ZaloDeskConversationDto, ZaloDeskMessageDto } from "@/lib/zalo-desk/realtime-events";

type DeskProfile = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  role?: "owner" | "admin" | "member";
  isSelf?: boolean;
};

type MediaItem = {
  id: string;
  url: string;
  mediaType: string;
  sentAt: string;
};

type LinkItem = {
  id: string;
  url: string;
  title: string;
  sentAt: string;
  sentAtLabel: string;
};

type FileItem = {
  id: string;
  name: string;
  url: string | null;
  sentAt: string;
  sentAtLabel: string;
};

type GroupSettings = {
  blockName: boolean;
  signAdminMsg: boolean;
  setTopicOnly: boolean;
  enableMsgHistory: boolean;
  joinAppr: boolean;
  lockCreatePost: boolean;
  lockCreatePoll: boolean;
  lockSendMsg: boolean;
  lockViewMember: boolean;
};

type StoreItem = {
  id: string;
  url: string | null;
  thumbUrl: string | null;
  title: string;
  mediaType: string;
  sentAt: string;
  sentAtLabel: string;
};

type BoardPayload = {
  reminders: Array<{
    id: string;
    title: string;
    emoji: string;
    startTimeLabel: string;
    startTime: number;
  }>;
  notes: Array<{ id: string; title: string; createTimeLabel: string }>;
  pins: Array<{ id: string; title: string; createTimeLabel: string }>;
  polls: DeskPoll[];
  relatedGroups: Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
  }>;
};

export type ConversationInfoPayload = {
  conversation: ZaloDeskConversationDto;
  threadType: "USER" | "GROUP";
  memberCount: number | null;
  members: DeskProfile[];
  memberAvatarSample: string[];
  hasMoreMembers?: boolean;
  creatorId: string | null;
  adminIds: string[];
  ownId: string | null;
  isAdmin: boolean;
  isOwner: boolean;
  settings: GroupSettings | null;
  prefs: {
    muted: boolean;
    pinned: boolean;
    hidden: boolean;
    autoDeleteTtl: number;
  };
  boardCounts: {
    reminders: number;
    notes: number;
    pins: number;
    polls: number;
    board: number;
  };
  relatedGroupCount: number | null;
  peer: DeskProfile | null;
  media: MediaItem[];
  files: FileItem[];
  links: LinkItem[];
  online: boolean;
};

type FriendItem = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
};

type View =
  | "main"
  | "members"
  | "addMembers"
  | "manage"
  | "reminders"
  | "board"
  | "storeMedia"
  | "storeFiles"
  | "storeLinks"
  | "related"
  | "createGroup";

type Props = {
  friendRevision: number;
  permissions: Record<WriteAction, boolean>;
  polls: PollControls;
  openBoard: boolean;
  onBoardOpened: () => void;
  onPreview: (preview: MediaPreview) => void;
  messages: ZaloDeskMessageDto[];
  conversationId: string;
  fallback: ZaloDeskConversationDto;
  onClose: () => void;
  onConversationPatch?: (row: ZaloDeskConversationDto) => void;
  onConversationRemoved?: (id: string) => void;
  onOpenConversation?: (row: ZaloDeskConversationDto) => void;
  onMeta?: (meta: {
    members: DeskProfile[];
    hasMoreMembers: boolean;
    memberCount: number | null;
    memberAvatarSample: string[];
  }) => void;
};

const AUTO_DELETE_OPTIONS: Array<{ ttl: number; label: string }> = [
  { ttl: 0, label: "Không bao giờ" },
  { ttl: 86_400_000, label: "1 ngày" },
  { ttl: 604_800_000, label: "7 ngày" },
  { ttl: 1_209_600_000, label: "14 ngày" },
];

function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-[#eef0f2]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-[14px] font-semibold text-[#081c36]">{title}</span>
        <ChevronDown
          className={`h-4 w-4 text-zinc-400 transition ${open ? "rotate-0" : "-rotate-90"}`}
        />
      </button>
      {open ? <div className="px-4 pb-3">{children}</div> : null}
    </section>
  );
}

function ActionBtn({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-[72px] flex-col items-center gap-1.5 text-[11px] text-[#3d4a5c] disabled:opacity-50"
      title={label}
    >
      <span className="grid h-10 w-10 place-items-center rounded-full bg-[#f1f3f5] text-[#081c36]">
        {icon}
      </span>
      <span className="line-clamp-2 text-center leading-tight">{label}</span>
    </button>
  );
}

function RowBtn({
  icon,
  label,
  hint,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] text-[#081c36] hover:bg-[#f7f8fa]"
    >
      <span className="text-[#3d4a5c]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? (
          <span className="block text-[12px] text-zinc-400">{hint}</span>
        ) : null}
      </span>
      <ChevronRight className="h-4 w-4 text-zinc-300" />
    </button>
  );
}

function Toggle({
  on,
  disabled,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 rounded-full transition disabled:opacity-50 ${
        on ? "bg-[var(--zd-blue)]" : "bg-[#d1d5db]"
      }`}
      aria-pressed={on}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
          on ? "left-[18px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

async function postAction(
  conversationId: string,
  body: Record<string, unknown>,
) {
  const res = await fetch(
    `/api/zalo-desk/conversations/${conversationId}/actions`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.message || json.code || "ACTION_FAILED");
  }
  return json;
}

export function ConversationInfoPanel({
  friendRevision,
  permissions,
  polls,
  openBoard,
  onBoardOpened,
  onPreview,
  messages,
  conversationId,
  fallback,
  onClose,
  onConversationPatch,
  onConversationRemoved,
  onOpenConversation,
  onMeta,
}: Props) {
  const [data, setData] = useState<ConversationInfoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [view, setView] = useState<View>("main");

  const [members, setMembers] = useState<DeskProfile[]>([]);
  const [memberPage, setMemberPage] = useState(1);
  const [hasMoreMembers, setHasMoreMembers] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [friendQ, setFriendQ] = useState("");
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);

  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);

  const storeRequest = useRef(0);
  const [storeItems, setStoreItems] = useState<StoreItem[]>([]);
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeHasMore, setStoreHasMore] = useState(false);
  const [storeLastId, setStoreLastId] = useState<string | number | null>(null);

  const [groupNameDraft, setGroupNameDraft] = useState("");
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [reminderDraft, setReminderDraft] = useState("");
  const [pollQuestion, setPollQuestion] = useState("");
  const [multiple, setMultiple] = useState(false);
  const [pollOptions, setPollOptions] = useState("Có\nKhông");
  const [createGroupName, setCreateGroupName] = useState("");

  const reloadInfo = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${conversationId}/info`,
        { credentials: "include" },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.code || "LOAD_INFO_FAILED");
      const payload = json as ConversationInfoPayload;
      setData(payload);
      setMembers(payload.members ?? []);
      setHasMoreMembers(Boolean(payload.hasMoreMembers));
      setMemberPage(1);
      setGroupNameDraft(payload.conversation.title);
      onConversationPatch?.(payload.conversation);
      onMeta?.({
        members: payload.members ?? [],
        hasMoreMembers: Boolean(payload.hasMoreMembers),
        memberCount: payload.memberCount,
        memberAvatarSample:
          payload.memberAvatarSample?.length > 0
            ? payload.memberAvatarSample
            : (payload.members ?? [])
                .map((m) => m.avatarUrl)
                .filter((u): u is string => Boolean(u))
                .slice(0, 4),
      });
    } catch (e) {
      if (!opts?.quiet) {
        setError(e instanceof Error ? e.message : "LOAD_INFO_FAILED");
      }
    } finally {
      if (!opts?.quiet) setLoading(false);
    }
    // Parent often passes inline handlers — only re-bind on conversation change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Realtime and history repairs can arrive before or after the info request.
  const previews = useMemo(() => {
    const media = new Map(data?.media.map(item => [item.url, item]));
    const files = new Map(data?.files.map(item => [item.url || item.id, item]));
    const links = new Map(data?.links.map(item => [item.url, item]));
    for (const message of messages) {
      if (message.conversationId !== conversationId) continue;
      const { id, sentAt, mediaUrl: url, mediaType, body } = message;
      if (url && mediaType && ["image", "video", "gif"].includes(mediaType)) {
        media.set(url, { id, sentAt, url, mediaType });
      }
      if (url && mediaType === "file") {
        files.delete(id);
        if (!files.has(url)) files.set(url, {
          id, sentAt, url, name: splitDeskFileBody(body).name.slice(0, 160),
          sentAtLabel: new Date(sentAt).toLocaleDateString("vi-VN"),
        });
      }
      for (const raw of body.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
        const href = raw.replace(/[),.;]+$/g, "");
        if (links.has(href) || !URL.canParse(href)) continue;
        links.set(href, {
          id: id + href, sentAt, url: href, title: new URL(href).hostname,
          sentAtLabel: new Date(sentAt).toLocaleDateString("vi-VN"),
        });
      }
    }
    const newest = (a: { sentAt: string }, b: { sentAt: string }) => b.sentAt.localeCompare(a.sentAt);
    return {
      media: [...media.values()].sort(newest),
      files: [...files.values()].sort(newest),
      links: [...links.values()].sort(newest),
    };
  }, [messages, conversationId, data]);

  useEffect(() => {
    setView("main");
    setActionError(null);
    setBoard(null);
    setStoreItems([]);
    setSelectedFriendIds([]);
    void reloadInfo();
  }, [conversationId, reloadInfo]);

  const conv = data?.conversation ?? fallback;
  const isGroup = (data?.threadType ?? fallback.threadType) === "GROUP";
  const memberCount = data?.memberCount ?? null;
  const muted = data?.prefs.muted ?? false;
  const pinned = data?.prefs.pinned ?? false;
  const hidden = data?.prefs.hidden ?? false;
  const autoDeleteTtl = data?.prefs.autoDeleteTtl ?? 0;
  const isAdmin = data?.isAdmin ?? false;
  const isOwner = data?.isOwner ?? false;
  const online = data?.online ?? false;
  const memberAvatars =
    data?.memberAvatarSample?.length
      ? data.memberAvatarSample
      : data?.members
          ?.map((m) => m.avatarUrl)
          .filter((u): u is string => Boolean(u))
          .slice(0, 4) ?? [];

  async function runAction(body: Record<string, unknown>, after?: () => void) {
    if (!permissions[deskAction(String(body.action))]) {
      setActionError("Bạn không có quyền thực hiện thao tác này.");
      return;
    }
    if (!online) {
      setActionError("Nick offline — không thể thao tác");
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const json = await postAction(conversationId, body);
      if (json.conversation) {
        onConversationPatch?.(json.conversation);
      }
      if (body.action === "setNickname") {
        after?.();
        return;
      }
      // Pin flag drives inbox sort + Zalo-style pinned row styling.
      if (body.action === "pin" && typeof body.pinned === "boolean") {
        const nextPinned = body.pinned as boolean;
        const patched = {
          ...(data?.conversation ?? fallback),
          pinned: nextPinned,
        };
        setData((prev) =>
          prev
            ? {
                ...prev,
                prefs: { ...prev.prefs, pinned: nextPinned },
                conversation: { ...prev.conversation, pinned: nextPinned },
              }
            : prev,
        );
        onConversationPatch?.(patched);
        after?.();
        void reloadInfo({ quiet: true });
        return;
      }
      if (json.removedConversationId) {
        onConversationRemoved?.(json.removedConversationId);
        onClose();
        return;
      }
      if (body.action === "createGroup" && json.conversation) {
        onOpenConversation?.(json.conversation);
        onClose();
        return;
      }
      after?.();
      await reloadInfo({ quiet: true });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "ACTION_FAILED");
    } finally {
      setBusy(false);
    }
  }

  async function loadFriends() {
    setFriendsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (friendQ.trim()) qs.set("q", friendQ.trim());
      qs.set("take", "120");
      const res = await fetch(
        `/api/zalo-desk/accounts/${conv.accountId}/friends?${qs}`,
        { credentials: "include" },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.code || "FRIENDS_FAILED");
      const existing = new Set((data?.members ?? []).map((m) => m.id));
      if (!isGroup) existing.add(conv.threadId);
      setFriends(
        (json.items as FriendItem[]).filter((f) => !existing.has(f.id)),
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "FRIENDS_FAILED");
    } finally {
      setFriendsLoading(false);
    }
  }

  async function loadMoreMembers() {
    setMembersLoading(true);
    try {
      const next = memberPage + 1;
      const res = await fetch(
        `/api/zalo-desk/conversations/${conversationId}/members?page=${next}&count=40`,
        { credentials: "include" },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.code || "MEMBERS_FAILED");
      setMembers((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const extra = (json.members as DeskProfile[]).filter(
          (m) => !seen.has(m.id),
        );
        return [...prev, ...extra];
      });
      setMemberPage(next);
      setHasMoreMembers(Boolean(json.hasMore));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "MEMBERS_FAILED");
    } finally {
      setMembersLoading(false);
    }
  }

  async function loadBoard() {
    setBoardLoading(true);
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${conversationId}/board`,
        { credentials: "include" },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.code || "BOARD_FAILED");
      setBoard(json as BoardPayload);
      if (isGroup && !json.boardUnavailable && json.polls) polls.receive(json.polls);
      if (json.boardUnavailable) setActionError("Chưa tải được bảng tin nhóm từ Zalo.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "BOARD_FAILED");
    } finally {
      setBoardLoading(false);
    }
  }

  async function loadStore(
    mediaType: "media" | "file" | "link",
    append = false,
  ) {
    const request = ++storeRequest.current;
    if (!append) {
      setStoreItems([]);
      setStoreLastId(null);
      setStoreHasMore(false);
    }
    setStoreLoading(true);
    try {
      const qs = new URLSearchParams({
        mediaType,
        limit: "24",
      });
      if (append && storeLastId != null) qs.set("lastId", String(storeLastId));
      const res = await fetch(
        `/api/zalo-desk/conversations/${conversationId}/store?${qs}`,
        { credentials: "include" },
      );
      const json = await res.json();
      if (request !== storeRequest.current) return;
      if (!res.ok) throw new Error(json.code || "STORE_FAILED");
      const items = (json.items ?? []) as StoreItem[];
      setStoreItems(prev => {
        const rows = append ? [...prev, ...items] : items;
        return [...new Map(rows.map(item => [item.url || item.id, item])).values()];
      });
      setStoreHasMore(Boolean(json.hasMore));
      setStoreLastId(json.lastId ?? null);
    } catch (e) {
      if (request === storeRequest.current) setActionError(e instanceof Error ? e.message : "STORE_FAILED");
    } finally {
      if (request === storeRequest.current) setStoreLoading(false);
    }
  }

  function openView(next: View) {
    setActionError(null);
    setView(next);
    if (next === "addMembers" || next === "createGroup") {
      void loadFriends();
    }
    if (next === "reminders" || next === "board" || next === "related") {
      void loadBoard();
    }
    if (next === "storeMedia") void loadStore("media");
    if (next === "storeFiles") void loadStore("file");
    if (next === "storeLinks") void loadStore("link");
  }

  useEffect(() => {
    if (!openBoard || !isGroup) return;
    openView("board");
    onBoardOpened();
  });

  const headerTitle =
    view === "main"
      ? isGroup
        ? "Thông tin nhóm"
        : "Thông tin hội thoại"
      : view === "members"
        ? "Thành viên"
        : view === "addMembers"
          ? "Thêm thành viên"
          : view === "manage"
            ? "Quản lý nhóm"
            : view === "reminders"
              ? "Danh sách nhắc hẹn"
              : view === "board"
                ? "Ghi chú, ghim, bình chọn"
                : view === "storeMedia"
                  ? "Ảnh/Video"
                  : view === "storeFiles"
                    ? "File"
                    : view === "storeLinks"
                      ? "Link"
                      : view === "related"
                        ? "Nhóm chung"
                        : "Tạo nhóm trò chuyện";

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[min(100%,300px)] max-w-[300px] shrink-0 overflow-hidden @min-[1000px]:static @min-[1000px]:relative flex-col border-l border-[#e5e7eb] bg-white">
      <header className="relative flex h-[52px] shrink-0 items-center justify-center border-b border-[#eef0f2] px-4">
        {view !== "main" ? (
          <button
            type="button"
            onClick={() => setView("main")}
            className="absolute left-3 grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-[#f0f2f5]"
            title="Quay lại"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        ) : null}
        <h2 className="px-8 text-center text-[15px] font-semibold text-[#081c36]">
          {headerTitle}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-[#f0f2f5]"
          title="Đóng"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="grid place-items-center py-20 text-zinc-400">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--zd-blue)]" />
          </div>
        ) : error ? (
          <p className="px-4 py-10 text-center text-[13px] text-rose-600">
            Không tải được thông tin ({error})
          </p>
        ) : view === "main" ? (
          <>
            <div className="flex flex-col items-center px-4 pb-4 pt-5">
              {!isGroup && <FriendButton view={{ kind: "profile", peer: { id: conv.threadId, name: conv.title, avatar: conv.avatarUrl } }} label="Thông tin tài khoản" />}
              <DeskThreadAvatar
                name={fallback.title}
                avatarUrl={conv.avatarUrl}
                memberAvatars={memberAvatars}
                sizeClass="h-16 w-16"
                textClass="text-lg"
              />
              <div className="mt-3 max-w-full break-words text-center text-[16px] font-semibold text-[#081c36]">
                {fallback.title}
              </div>
              {!isGroup && permissions.update && (nicknameDraft === null ? (
                <button
                  type="button"
                  disabled={!online}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-wewin-navy hover:bg-wewin-accent-blue-bg disabled:opacity-50"
                  onClick={() => {
                    setActionError(null);
                    setNicknameDraft(fallback.nickname ?? "");
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" /> Đổi tên
                </button>
              ) : (
                <form
                  className="mt-3 w-full space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void runAction({ action: "setNickname", nickname: nicknameDraft }, () => setNicknameDraft(null));
                  }}
                >
                  <label className="block text-xs font-medium text-wewin-navy">
                    Tên gợi nhớ trên Zalo
                    <input
                      autoFocus
                      maxLength={100}
                      value={nicknameDraft}
                      disabled={busy}
                      onChange={(event) => setNicknameDraft(event.target.value)}
                      className="mt-1 w-full rounded-md border border-wewin-border px-2.5 py-2 text-sm focus:border-wewin-accent-blue focus:outline-none"
                    />
                  </label>
                  <div className="flex flex-wrap items-center justify-end gap-2 text-xs font-medium">
                    {fallback.nickname ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="mr-auto rounded px-1 py-1.5 text-zinc-600 hover:bg-zinc-100 disabled:opacity-50"
                        onClick={() => void runAction({ action: "setNickname", nickname: null }, () => setNicknameDraft(null))}
                      >
                        Xóa tên gợi nhớ
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      className="rounded px-2 py-1.5 text-zinc-600 hover:bg-zinc-100 disabled:opacity-50"
                      onClick={() => {
                        setNicknameDraft(null);
                        setActionError(null);
                      }}
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !nicknameDraft.trim() || nicknameDraft.trim() === fallback.nickname}
                      className="rounded bg-wewin-navy px-3 py-1.5 text-white disabled:opacity-50"
                    >
                      Lưu
                    </button>
                  </div>
                </form>
              ))}
              {isGroup && memberCount != null ? (
                <div className="mt-0.5 text-[12px] text-zinc-500">
                  {memberCount} thành viên
                </div>
              ) : null}

              <div className="mt-4 flex w-full justify-center gap-1">
                <ActionBtn
                  icon={
                    muted ? (
                      <BellOff className="h-4 w-4" />
                    ) : (
                      <Bell className="h-4 w-4" />
                    )
                  }
                  label={muted ? "Bật thông báo" : "Tắt thông báo"}
                  disabled={busy || !online}
                  onClick={() =>
                    void runAction({ action: "mute", muted: !muted })
                  }
                />
                <ActionBtn
                  icon={
                    pinned ? (
                      <PinOff className="h-4 w-4" />
                    ) : (
                      <Pin className="h-4 w-4" />
                    )
                  }
                  label={pinned ? "Bỏ ghim hội thoại" : "Ghim hội thoại"}
                  disabled={busy || !online}
                  onClick={() =>
                    void runAction({ action: "pin", pinned: !pinned })
                  }
                />
                {isGroup ? (
                  <>
                    <ActionBtn
                      icon={<UserPlus className="h-4 w-4" />}
                      label="Thêm thành viên"
                      disabled={!online}
                      onClick={() => openView("addMembers")}
                    />
                    <ActionBtn
                      icon={<Settings2 className="h-4 w-4" />}
                      label="Quản lý nhóm"
                      onClick={() => openView("manage")}
                    />
                  </>
                ) : (
                  <ActionBtn
                    icon={<UserPlus className="h-4 w-4" />}
                    label="Tạo nhóm trò chuyện"
                    disabled={!online}
                    onClick={() => openView("createGroup")}
                  />
                )}
              </div>
            </div>

            {actionError ? (
              <p className="px-4 pb-2 text-center text-[12px] text-rose-600">
                {actionError}
              </p>
            ) : null}

            {isGroup ? (
              <section className="border-y border-[#eef0f2]">
                <button
                  type="button"
                  onClick={() => openView("members")}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#f7f8fa]"
                >
                  <Users className="h-4 w-4 text-[#3d4a5c]" />
                  <span className="flex-1 text-[14px] text-[#081c36]">
                    {memberCount != null
                      ? `${memberCount} thành viên`
                      : "Thành viên nhóm"}
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-300" />
                </button>
              </section>
            ) : (
              <section className="space-y-0.5 border-y border-[#eef0f2] py-1">
                <RowBtn
                  icon={<Clock3 className="h-4 w-4" />}
                  label="Danh sách nhắc hẹn"
                  hint={
                    data?.boardCounts.reminders
                      ? `${data.boardCounts.reminders} nhắc hẹn`
                      : undefined
                  }
                  onClick={() => openView("reminders")}
                />
                <RowBtn
                  icon={<Users className="h-4 w-4" />}
                  label="Nhóm chung"
                  hint={
                    data?.relatedGroupCount != null
                      ? `${data.relatedGroupCount} nhóm`
                      : undefined
                  }
                  onClick={() => openView("related")}
                />
              </section>
            )}

            {isGroup ? (
              <section className="space-y-0.5 border-b border-[#eef0f2] py-1">
                <div className="px-4 py-2 text-[13px] font-semibold text-[#081c36]">
                  Bảng tin nhóm
                </div>
                <RowBtn
                  icon={<Clock3 className="h-4 w-4" />}
                  label="Danh sách nhắc hẹn"
                  hint={
                    data?.boardCounts.reminders
                      ? `${data.boardCounts.reminders}`
                      : undefined
                  }
                  onClick={() => openView("reminders")}
                />
                <RowBtn
                  icon={<StickyNote className="h-4 w-4" />}
                  label="Ghi chú, ghim, bình chọn"
                  hint={
                    data?.boardCounts.board
                      ? `${data.boardCounts.board}`
                      : undefined
                  }
                  onClick={() => openView("board")}
                />
              </section>
            ) : null}

            <Section title="Ảnh/Video">
              {previews.media.length > 0 ? (
                <>
                  <DeskMediaGrid items={previews.media} onPreview={onPreview} compact />
                  <button
                    type="button"
                    onClick={() => openView("storeMedia")}
                    className="mt-2 w-full rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium text-[#081c36] hover:bg-[#e8eaed]"
                  >
                    Xem tất cả
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => openView("storeMedia")}
                  className="w-full py-3 text-center text-[12px] text-zinc-400 hover:text-[#081c36]"
                >
                  Xem kho ảnh/video
                </button>
              )}
            </Section>

            <Section title="File">
              {previews.files.length > 0 ? (
                <>
                  <ul className="space-y-1">
                    {previews.files.slice(0, 6).map((f) => (
                      <li key={f.url || f.id}>
                        {f.url ? (
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-2 rounded-lg px-1 py-1.5 hover:bg-[#f7f8fa]"
                          >
                            <FileText className="h-4 w-4 shrink-0 text-[var(--zd-blue)]" />
                            <span className="min-w-0 flex-1 truncate text-[13px] text-[#081c36]">
                              {f.name}
                            </span>
                            <span className="shrink-0 text-[11px] text-zinc-400">
                              {f.sentAtLabel}
                            </span>
                          </a>
                        ) : (
                          <div className="flex items-center gap-2 px-1 py-1.5">
                            <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                            <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-500">
                              {f.name}
                            </span>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => openView("storeFiles")}
                    className="mt-2 w-full rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium text-[#081c36] hover:bg-[#e8eaed]"
                  >
                    Xem tất cả
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => openView("storeFiles")}
                  className="w-full py-3 text-center text-[12px] text-zinc-400 hover:text-[#081c36]"
                >
                  Xem kho file
                </button>
              )}
            </Section>

            <Section title="Link">
              {previews.links.length > 0 ? (
                <>
                  <ul className="space-y-1">
                    {previews.links.slice(0, 8).map((l) => (
                      <li key={l.url}>
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-start gap-2 rounded-lg px-1 py-1.5 hover:bg-[#f7f8fa]"
                        >
                          <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--zd-blue)]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-[#081c36]">
                              {l.title}
                            </span>
                            <span className="block truncate text-[12px] text-[var(--zd-blue)]">
                              {l.url}
                            </span>
                          </span>
                          <span className="shrink-0 text-[11px] text-zinc-400">
                            {l.sentAtLabel}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => openView("storeLinks")}
                    className="mt-2 w-full rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium text-[#081c36] hover:bg-[#e8eaed]"
                  >
                    Xem tất cả
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => openView("storeLinks")}
                  className="w-full py-3 text-center text-[12px] text-zinc-400 hover:text-[#081c36]"
                >
                  Xem kho link
                </button>
              )}
            </Section>

            <Section title="Thiết lập bảo mật" defaultOpen={false}>
              <div className="space-y-3 py-1">
                <div className="flex items-start gap-3 text-[14px] text-[#081c36]">
                  <Clock3 className="mt-0.5 h-4 w-4 text-[#3d4a5c]" />
                  <div className="min-w-0 flex-1">
                    <div>Tin nhắn tự xóa</div>
                    <select
                      className="mt-1 w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px] disabled:opacity-50"
                      value={autoDeleteTtl}
                      disabled={
                        busy || !online || (isGroup && !isOwner)
                      }
                      onChange={(e) =>
                        void runAction({
                          action: "autoDelete",
                          ttl: Number(e.target.value),
                        })
                      }
                    >
                      {AUTO_DELETE_OPTIONS.map((o) => (
                        <option key={o.ttl} value={o.ttl}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {isGroup && !isOwner ? (
                      <div className="mt-1 text-[12px] text-zinc-400">
                        Chỉ dành cho trưởng nhóm
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[14px] text-[#081c36]">
                  <EyeOff className="h-4 w-4 text-[#3d4a5c]" />
                  <span className="flex-1">Ẩn trò chuyện</span>
                  <Toggle
                    on={hidden}
                    disabled={busy || !online}
                    onChange={(next) =>
                      void runAction({ action: "hide", hidden: next })
                    }
                  />
                </div>
              </div>
            </Section>
          </>
        ) : view === "members" ? (
          <MembersView
            accountId={conv.accountId}
            memberCount={memberCount}
            canInvite={permissions.create}
            revision={friendRevision}
            members={members}
            hasMore={hasMoreMembers}
            loadingMore={membersLoading}
            busy={busy}
            online={online}
            isAdmin={isAdmin}
            isOwner={isOwner}
            actionError={actionError}
            onLoadMore={() => void loadMoreMembers()}
            onRemove={(memberId) =>
              void runAction(
                { action: "removeMembers", memberIds: [memberId] },
                () =>
                  setMembers((prev) => prev.filter((m) => m.id !== memberId)),
              )
            }
            onAddDeputy={(memberId) =>
              void runAction({ action: "addDeputy", memberId })
            }
            onRemoveDeputy={(memberId) =>
              void runAction({ action: "removeDeputy", memberId })
            }
            onAdd={() => openView("addMembers")}
          />
        ) : view === "addMembers" || view === "createGroup" ? (
          <FriendPickerView
            friends={friends}
            loading={friendsLoading}
            q={friendQ}
            selectedIds={selectedFriendIds}
            busy={busy}
            actionError={actionError}
            mode={view === "createGroup" ? "createGroup" : "addMembers"}
            groupName={createGroupName}
            onGroupNameChange={setCreateGroupName}
            onQChange={setFriendQ}
            onSearch={() => void loadFriends()}
            onToggle={(id) =>
              setSelectedFriendIds((prev) =>
                prev.includes(id)
                  ? prev.filter((x) => x !== id)
                  : [...prev, id],
              )
            }
            onSubmit={() => {
              if (view === "createGroup") {
                void runAction({
                  action: "createGroup",
                  memberIds: selectedFriendIds,
                  name: createGroupName.trim() || undefined,
                });
              } else {
                void runAction(
                  {
                    action: "addMembers",
                    memberIds: selectedFriendIds,
                  },
                  () => {
                    setSelectedFriendIds([]);
                    setView("members");
                  },
                );
              }
            }}
          />
        ) : view === "manage" ? (
          <ManageView
            settings={data?.settings ?? null}
            groupName={groupNameDraft}
            busy={busy}
            online={online}
            isAdmin={isAdmin}
            isOwner={isOwner}
            actionError={actionError}
            onNameChange={setGroupNameDraft}
            onRename={() =>
              void runAction({
                action: "changeName",
                name: groupNameDraft.trim(),
              })
            }
            onToggleSetting={(key, value) =>
              void runAction({
                action: "updateSettings",
                settings: { [key]: value },
              })
            }
            onLeave={() => {
              if (confirm("Rời nhóm này?")) {
                void runAction({ action: "leave", silent: false });
              }
            }}
            onDisperse={() => {
              if (
                confirm(
                  "Giải tán nhóm? Thao tác này không thể hoàn tác trên Zalo.",
                )
              ) {
                void runAction({ action: "disperse" });
              }
            }}
          />
        ) : view === "reminders" ? (
          <RemindersView
            loading={boardLoading}
            reminders={board?.reminders ?? []}
            busy={busy}
            online={online}
            actionError={actionError}
            draft={reminderDraft}
            onDraftChange={setReminderDraft}
            onCreate={() =>
              void runAction(
                {
                  action: "createReminder",
                  title: reminderDraft.trim(),
                },
                () => {
                  setReminderDraft("");
                  void loadBoard();
                },
              )
            }
            onRemove={(reminderId) =>
              void runAction({ action: "removeReminder", reminderId }, () =>
                void loadBoard(),
              )
            }
          />
        ) : view === "board" ? (
          <BoardView
            loading={boardLoading}
            board={board}
            busy={busy}
            online={online}
            actionError={actionError}
            noteDraft={noteDraft}
            polls={polls}
            multiple={multiple}
            onMultipleChange={setMultiple}
            pollQuestion={pollQuestion}
            pollOptions={pollOptions}
            onNoteDraftChange={setNoteDraft}
            onPollQuestionChange={setPollQuestion}
            onPollOptionsChange={setPollOptions}
            onCreateNote={() =>
              void runAction(
                { action: "createNote", title: noteDraft.trim(), pinAct: true },
                () => {
                  setNoteDraft("");
                  void loadBoard();
                },
              )
            }
            onCreatePoll={() => {
              const options = pollOptions
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean);
              void runAction(
                {
                  action: "createPoll",
                  question: pollQuestion.trim(),
                  allowMultiChoices: multiple,
                  options,
                },
                () => {
                  setMultiple(false);
                  setPollQuestion("");
                  setPollOptions("Có\nKhông");
                  void loadBoard();
                },
              );
            }}
          />
        ) : view === "related" ? (
          <RelatedView
            loading={boardLoading}
            groups={board?.relatedGroups ?? []}
            actionError={actionError}
          />
        ) : (
          <StoreView
            onPreview={onPreview}
            items={storeItems}
            loading={storeLoading}
            hasMore={storeHasMore}
            kind={
              view === "storeMedia"
                ? "media"
                : view === "storeFiles"
                  ? "file"
                  : "link"
            }
            onLoadMore={() =>
              void loadStore(
                view === "storeMedia"
                  ? "media"
                  : view === "storeFiles"
                    ? "file"
                    : "link",
                true,
              )
            }
          />
        )}
      </div>
    </aside>
  );
}

function MembersView({
  accountId,
  memberCount,
  canInvite,
  revision,
  members,
  hasMore,
  loadingMore,
  busy,
  online,
  isAdmin,
  isOwner,
  actionError,
  onLoadMore,
  onRemove,
  onAddDeputy,
  onRemoveDeputy,
  onAdd,
}: {
  accountId: string;
  memberCount: number | null;
  canInvite: boolean;
  revision: number;
  members: DeskProfile[];
  hasMore: boolean;
  loadingMore: boolean;
  busy: boolean;
  online: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  actionError: string | null;
  onLoadMore: () => void;
  onRemove: (id: string) => void;
  onAddDeputy: (id: string) => void;
  onRemoveDeputy: (id: string) => void;
  onAdd: () => void;
}) {
  const open = useContext(FriendContext);
  const [query, setQuery] = useState("");
  const [relations, setRelations] = useState<Record<string, string>>({});
  const connected = online && Boolean(open);
  const memberIds = useMemo(
    () => members.filter((m) => !m.isSelf).map((m) => m.id),
    [members],
  );
  useEffect(() => {
    let live = true;
    setRelations({});
    if (!connected || !canInvite) return;
    async function load() {
      for (let offset = 0; live && offset < memberIds.length; offset += 200) {
        const ids = memberIds.slice(offset, offset + 200);
        const result = await requestJson(
          `/api/zalo-desk/accounts/${accountId}/friend-actions`,
          { action: "memberRelations", ids },
        );
        if (live)
          setRelations((prev) => ({
            ...prev,
            ...Object.fromEntries(
              ids.map((id) => [id, result.relations[id] || "available"]),
            ),
          }));
      }
    }
    // Member profiles remain accessible if the bulk relationship lookup fails.
    void load().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [accountId, memberIds, revision, canInvite, connected]);
  const search = (name: string) =>
    name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replaceAll("đ", "d");
  const term = search(query.trim());
  const visible = members.filter((m) => search(m.displayName).includes(term));
  return (
    <div className="pb-4">
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-[13px] text-zinc-500">
          Danh sách thành viên ({memberCount ?? members.length})
        </span>
        <button
          type="button"
          onClick={onAdd}
          disabled={!online}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--zd-blue-soft)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--zd-blue)] disabled:opacity-50"
        >
          <UserPlus className="h-3.5 w-3.5" />
          Thêm
        </button>
      </div>
      {actionError ? (
        <p className="px-4 pb-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}
      <label className="mx-4 mb-2 flex items-center gap-2 rounded-lg border border-wewin-border px-3 focus-within:border-wewin-accent-blue">
        <Search size={15} className="text-zinc-500" />
        <input
          type="search"
          aria-label="Tìm kiếm thành viên"
          placeholder="Tìm kiếm thành viên"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-0 flex-1 py-2 text-sm outline-none"
        />
      </label>
      {!visible.length && (
        <p className="px-4 py-3 text-sm text-zinc-500">
          {hasMore
            ? "Chưa tìm thấy trong số thành viên đã tải."
            : "Không tìm thấy thành viên."}
        </p>
      )}
      <ul className="px-2">
        {visible.map((m) => {
          const peer = {
            id: m.id,
            name: m.displayName,
            avatar: m.avatarUrl,
            fromGroup: true,
          };
          const relation = relations[m.id];
          return (
            <li
              key={m.id}
              className="flex flex-wrap items-center gap-1 rounded-lg px-2 py-2 hover:bg-wewin-bg"
            >
              <button
                type="button"
                disabled={!open}
                aria-label={`Thông tin tài khoản ${m.displayName}`}
                onClick={() => open?.({ kind: "profile", peer })}
                className="flex min-w-20 flex-1 items-center gap-2.5 text-left"
              >
                <ZaloAvatar
                  name={m.displayName}
                  avatarUrl={m.avatarUrl}
                  sizeClass="h-9 w-9"
                />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-wewin-navy">
                    {m.displayName}
                    {m.isSelf && " (Bạn)"}
                  </span>
                  {m.role && m.role !== "member" && (
                    <span className="block text-[11px] text-zinc-500">
                      {m.role === "owner" ? "Trưởng nhóm" : "Phó nhóm"}
                    </span>
                  )}
                </span>
              </button>
              {!m.isSelf && canInvite && relation === "available" && (
                <button
                  type="button"
                  className="shrink-0 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-wewin-accent-blue hover:bg-blue-100"
                  onClick={() => open?.({ kind: "invite", peer })}
                >
                  Kết bạn
                </button>
              )}
              {(relation === "sent" || relation === "received") && (
                <button
                  className="rounded-lg px-2 py-1.5 text-xs text-wewin-navy"
                  onClick={() => open?.({ kind: "profile", peer })}
                >
                  {relation === "sent" ? "Đã gửi" : "Lời mời"}
                </button>
              )}
              {!m.isSelf && isAdmin && m.role !== "owner" ? (
                <div className="flex items-center gap-1">
                  {isOwner && m.role === "member" ? (
                    <button
                      type="button"
                      title="Thêm phó nhóm"
                      disabled={busy}
                      onClick={() => onAddDeputy(m.id)}
                      className="rounded p-1 text-zinc-400 hover:bg-white hover:text-[var(--zd-blue)]"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {isOwner && m.role === "admin" ? (
                    <button
                      type="button"
                      title="Gỡ phó nhóm"
                      disabled={busy}
                      onClick={() => onRemoveDeputy(m.id)}
                      className="rounded p-1 text-zinc-400 hover:bg-white hover:text-amber-600"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    title="Xóa khỏi nhóm"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Xóa ${m.displayName} khỏi nhóm?`)) {
                        onRemove(m.id);
                      }
                    }}
                    className="rounded p-1 text-zinc-400 hover:bg-white hover:text-rose-600"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {hasMore ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          className="mx-4 mt-2 w-[calc(100%-2rem)] rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium text-[#081c36]"
        >
          {loadingMore ? "Đang tải…" : "Xem thêm"}
        </button>
      ) : null}
    </div>
  );
}

function FriendPickerView({
  friends,
  loading,
  q,
  selectedIds,
  busy,
  actionError,
  mode,
  groupName,
  onGroupNameChange,
  onQChange,
  onSearch,
  onToggle,
  onSubmit,
}: {
  friends: FriendItem[];
  loading: boolean;
  q: string;
  selectedIds: string[];
  busy: boolean;
  actionError: string | null;
  mode: "addMembers" | "createGroup";
  groupName: string;
  onGroupNameChange: (v: string) => void;
  onQChange: (v: string) => void;
  onSearch: () => void;
  onToggle: (id: string) => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex h-full flex-col pb-4">
      {mode === "createGroup" ? (
        <div className="border-b border-[#eef0f2] px-4 py-3">
          <input
            value={groupName}
            onChange={(e) => onGroupNameChange(e.target.value)}
            placeholder="Tên nhóm (tuỳ chọn)"
            className="w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
            maxLength={100}
          />
        </div>
      ) : null}
      <div className="flex gap-2 border-b border-[#eef0f2] px-4 py-3">
        <input
          value={q}
          onChange={(e) => onQChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSearch();
          }}
          placeholder="Tìm bạn bè…"
          className="min-w-0 flex-1 rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
        />
        <button
          type="button"
          onClick={onSearch}
          className="rounded-lg bg-[#f1f3f5] px-3 text-[13px] font-medium"
        >
          Tìm
        </button>
      </div>
      {actionError ? (
        <p className="px-4 py-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {loading ? (
          <div className="grid place-items-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
          </div>
        ) : friends.length === 0 ? (
          <p className="py-8 text-center text-[12px] text-zinc-400">
            Không có bạn bè phù hợp
          </p>
        ) : (
          <ul>
            {friends.map((f) => {
              const on = selectedIds.includes(f.id);
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => onToggle(f.id)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-[#f7f8fa]"
                  >
                    <ZaloAvatar
                      name={f.displayName}
                      avatarUrl={f.avatarUrl}
                      sizeClass="h-9 w-9"
                      textClass="text-[10px]"
                    />
                    <span className="min-w-0 flex-1 truncate text-left text-[13px] text-[#081c36]">
                      {f.displayName}
                    </span>
                    <span
                      className={`grid h-5 w-5 place-items-center rounded-full border ${
                        on
                          ? "border-[var(--zd-blue)] bg-[var(--zd-blue)] text-white"
                          : "border-zinc-300"
                      }`}
                    >
                      {on ? "✓" : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="border-t border-[#eef0f2] px-4 py-3">
        <button
          type="button"
          disabled={busy || selectedIds.length === 0}
          onClick={onSubmit}
          className="w-full rounded-lg bg-[var(--zd-blue)] py-2.5 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {busy
            ? "Đang xử lý…"
            : mode === "createGroup"
              ? `Tạo nhóm (${selectedIds.length})`
              : `Thêm (${selectedIds.length})`}
        </button>
      </div>
    </div>
  );
}

function ManageView({
  settings,
  groupName,
  busy,
  online,
  isAdmin,
  isOwner,
  actionError,
  onNameChange,
  onRename,
  onToggleSetting,
  onLeave,
  onDisperse,
}: {
  settings: GroupSettings | null;
  groupName: string;
  busy: boolean;
  online: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  actionError: string | null;
  onNameChange: (v: string) => void;
  onRename: () => void;
  onToggleSetting: (key: keyof GroupSettings, value: boolean) => void;
  onLeave: () => void;
  onDisperse: () => void;
}) {
  const rows: Array<{ key: keyof GroupSettings; label: string }> = [
    { key: "blockName", label: "Chỉ admin đổi tên & ảnh nhóm" },
    { key: "signAdminMsg", label: "Đánh dấu tin nhắn của admin" },
    { key: "setTopicOnly", label: "Chỉ ghim ghi chú/bình chọn" },
    { key: "enableMsgHistory", label: "TV mới xem được tin gần đây" },
    { key: "joinAppr", label: "Phê duyệt thành viên mới" },
    { key: "lockCreatePost", label: "Khóa tạo ghi chú/nhắc hẹn" },
    { key: "lockCreatePoll", label: "Khóa tạo bình chọn" },
    { key: "lockSendMsg", label: "Chỉ admin được nhắn tin" },
    { key: "lockViewMember", label: "Ẩn danh sách thành viên (cộng đồng)" },
  ];

  return (
    <div className="pb-6">
      {actionError ? (
        <p className="px-4 py-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}
      <div className="border-b border-[#eef0f2] px-4 py-3">
        <label className="text-[12px] text-zinc-500">Tên nhóm</label>
        <div className="mt-1 flex gap-2">
          <input
            value={groupName}
            onChange={(e) => onNameChange(e.target.value)}
            disabled={!online || (!isAdmin && Boolean(settings?.blockName))}
            className="min-w-0 flex-1 rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)] disabled:opacity-50"
            maxLength={100}
          />
          <button
            type="button"
            disabled={busy || !groupName.trim() || !online}
            onClick={onRename}
            className="rounded-lg bg-[#f1f3f5] px-3 text-[13px] font-medium disabled:opacity-50"
          >
            Lưu
          </button>
        </div>
      </div>

      <div className="border-b border-[#eef0f2] py-2">
        <div className="px-4 py-2 text-[13px] font-semibold text-[#081c36]">
          Quyền nhóm
        </div>
        {!settings ? (
          <p className="px-4 py-3 text-[12px] text-zinc-400">
            {online
              ? "Chưa lấy được thiết lập nhóm"
              : "Nick offline — không tải được thiết lập"}
          </p>
        ) : (
          <ul>
            {rows.map((row) => (
              <li
                key={row.key}
                className="flex items-center gap-3 px-4 py-2.5 text-[13px] text-[#081c36]"
              >
                <span className="min-w-0 flex-1">{row.label}</span>
                <Toggle
                  on={settings[row.key]}
                  disabled={busy || !online || !isAdmin}
                  onChange={(next) => onToggleSetting(row.key, next)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 px-4 pt-4">
        <button
          type="button"
          disabled={busy || !online}
          onClick={onLeave}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-200 py-2.5 text-[13px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
        >
          <UserMinus className="h-4 w-4" />
          Rời nhóm
        </button>
        {isOwner ? (
          <button
            type="button"
            disabled={busy || !online}
            onClick={onDisperse}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-rose-600 py-2.5 text-[13px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Giải tán nhóm
          </button>
        ) : null}
      </div>
    </div>
  );
}

function RemindersView({
  loading,
  reminders,
  busy,
  online,
  actionError,
  draft,
  onDraftChange,
  onCreate,
  onRemove,
}: {
  loading: boolean;
  reminders: BoardPayload["reminders"];
  busy: boolean;
  online: boolean;
  actionError: string | null;
  draft: string;
  onDraftChange: (v: string) => void;
  onCreate: () => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="pb-4">
      <div className="border-b border-[#eef0f2] px-4 py-3">
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder="Nội dung nhắc hẹn…"
            className="min-w-0 flex-1 rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
            maxLength={200}
          />
          <button
            type="button"
            disabled={busy || !online || !draft.trim()}
            onClick={onCreate}
            className="rounded-lg bg-[var(--zd-blue)] px-3 text-[13px] font-medium text-white disabled:opacity-50"
          >
            Tạo
          </button>
        </div>
        <p className="mt-1 text-[11px] text-zinc-400">
          Mặc định nhắc sau 1 giờ (giống Zalo quick create).
        </p>
      </div>
      {actionError ? (
        <p className="px-4 py-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}
      {loading ? (
        <div className="grid place-items-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
        </div>
      ) : reminders.length === 0 ? (
        <p className="py-10 text-center text-[12px] text-zinc-400">
          Chưa có nhắc hẹn
        </p>
      ) : (
        <ul className="px-2 py-2">
          {reminders.map((r) => (
            <li
              key={r.id}
              className="flex items-start gap-2 rounded-lg px-2 py-2 hover:bg-[#f7f8fa]"
            >
              <span className="text-base">{r.emoji || "⏰"}</span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-[#081c36]">{r.title}</div>
                <div className="text-[11px] text-zinc-400">
                  {r.startTimeLabel}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(r.id)}
                className="rounded p-1 text-zinc-400 hover:text-rose-600"
                title="Xóa"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BoardView({
  loading,
  board,
  busy,
  online,
  actionError,
  noteDraft,
  pollQuestion,
  pollOptions,
  onNoteDraftChange,
  onPollQuestionChange,
  onPollOptionsChange,
  onCreateNote,
  onCreatePoll,
  polls,
  multiple,
  onMultipleChange,
}: {
  loading: boolean;
  board: BoardPayload | null;
  busy: boolean;
  online: boolean;
  actionError: string | null;
  noteDraft: string;
  pollQuestion: string;
  pollOptions: string;
  onNoteDraftChange: (v: string) => void;
  onPollQuestionChange: (v: string) => void;
  onPollOptionsChange: (v: string) => void;
  onCreateNote: () => void;
  onCreatePoll: () => void;
  polls: PollControls;
  multiple: boolean;
  onMultipleChange: (value: boolean) => void;
}) {
  return (
    <div className="space-y-4 pb-6">
      {actionError ? (
        <p className="px-4 pt-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}

      <div className="border-b border-[#eef0f2] px-4 py-3">
        <div className="text-[13px] font-semibold text-[#081c36]">
          Tạo ghi chú
        </div>
        <div className="mt-2 flex gap-2">
          <input
            value={noteDraft}
            onChange={(e) => onNoteDraftChange(e.target.value)}
            placeholder="Nội dung ghi chú…"
            className="min-w-0 flex-1 rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
            maxLength={500}
          />
          <button
            type="button"
            disabled={busy || !online || !noteDraft.trim()}
            onClick={onCreateNote}
            className="rounded-lg bg-[var(--zd-blue)] px-3 text-[13px] font-medium text-white disabled:opacity-50"
          >
            Ghim
          </button>
        </div>
      </div>

      <div className="border-b border-[#eef0f2] px-4 py-3">
        <div className="text-[13px] font-semibold text-[#081c36]">
          Tạo bình chọn
        </div>
        <input
          value={pollQuestion}
          onChange={(e) => onPollQuestionChange(e.target.value)}
          placeholder="Câu hỏi…"
          className="mt-2 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
          maxLength={200}
        />
        <textarea
          value={pollOptions}
          onChange={(e) => onPollOptionsChange(e.target.value)}
          placeholder={"Mỗi dòng một lựa chọn"}
          rows={3}
          className="mt-2 w-full rounded-lg border border-[#e5e7eb] px-3 py-2 text-[13px] outline-none focus:border-[var(--zd-blue)]"
        />
        <label className="mt-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={multiple} onChange={e => onMultipleChange(e.target.checked)} />
          Cho phép chọn nhiều phương án
        </label>
        <button
          type="button"
          disabled={busy || !online || !pollQuestion.trim() || pollOptions.split("\n").filter(o => o.trim()).length < 2}
          onClick={onCreatePoll}
          className="mt-2 w-full rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium disabled:opacity-50"
        >
          Tạo bình chọn
        </button>
      </div>

      {loading ? (
        <div className="grid place-items-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
        </div>
      ) : (
        <>
          <BoardList
            title="Ghi chú"
            empty="Chưa có ghi chú"
            items={(board?.notes ?? []).map((n) => ({
              id: n.id,
              title: n.title,
              hint: n.createTimeLabel,
            }))}
          />
          <BoardList
            title="Tin ghim"
            empty="Chưa có tin ghim"
            items={(board?.pins ?? []).map((n) => ({
              id: n.id,
              title: n.title,
              hint: n.createTimeLabel,
            }))}
          />
          <div className="px-4">
            <div className="mb-2 text-[13px] font-semibold text-[#081c36]">
              Bình chọn
            </div>
            {polls.items.length === 0 ? (
              <p className="py-4 text-center text-[12px] text-zinc-400">
                Chưa có bình chọn
              </p>
            ) : (
              <ul className="space-y-3">
                {polls.items.map(p => (
                  <li key={p.id}>
                    <DeskPollCard poll={p} controls={polls} disabled={busy || !online} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function BoardList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: Array<{ id: string; title: string; hint: string }>;
}) {
  return (
    <div className="px-4">
      <div className="mb-2 text-[13px] font-semibold text-[#081c36]">{title}</div>
      {items.length === 0 ? (
        <p className="py-3 text-center text-[12px] text-zinc-400">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-lg bg-[#f7f8fa] px-3 py-2 text-[13px] text-[#081c36]"
            >
              <div>{item.title}</div>
              {item.hint ? (
                <div className="text-[11px] text-zinc-400">{item.hint}</div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RelatedView({
  loading,
  groups,
  actionError,
}: {
  loading: boolean;
  groups: BoardPayload["relatedGroups"];
  actionError: string | null;
}) {
  return (
    <div className="pb-4">
      {actionError ? (
        <p className="px-4 py-2 text-[12px] text-rose-600">{actionError}</p>
      ) : null}
      {loading ? (
        <div className="grid place-items-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
        </div>
      ) : groups.length === 0 ? (
        <p className="py-10 text-center text-[12px] text-zinc-400">
          Không có nhóm chung
        </p>
      ) : (
        <ul className="px-2 py-2">
          {groups.map((g) => (
            <li
              key={g.id}
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5"
            >
              <ZaloAvatar
                name={g.name}
                avatarUrl={g.avatarUrl}
                sizeClass="h-9 w-9"
                textClass="text-[10px]"
              />
              <span className="truncate text-[13px] text-[#081c36]">
                {g.name}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StoreView({
  onPreview,
  items,
  loading,
  hasMore,
  kind,
  onLoadMore,
}: {
  onPreview: (preview: MediaPreview) => void;
  items: StoreItem[];
  loading: boolean;
  hasMore: boolean;
  kind: "media" | "file" | "link";
  onLoadMore: () => void;
}) {
  if (loading && items.length === 0) {
    return (
      <div className="grid place-items-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <p className="py-10 text-center text-[12px] text-zinc-400">
        {kind === "media"
          ? "Chưa có ảnh/video"
          : kind === "file"
            ? "Chưa có file"
            : "Chưa có link"}
      </p>
    );
  }

  return (
    <div className="px-4 py-3 pb-6">
      {kind === "media" ? (
        <DeskMediaGrid items={items} onPreview={onPreview} />
      ) : (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.url || item.id}>
              {item.url ? (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-lg px-1 py-1.5 hover:bg-[#f7f8fa]"
                >
                  {kind === "file" ? (
                    <FileText className="h-4 w-4 shrink-0 text-[var(--zd-blue)]" />
                  ) : (
                    <Link2 className="h-4 w-4 shrink-0 text-[var(--zd-blue)]" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[#081c36]">
                    {item.title || item.url}
                  </span>
                  <span className="shrink-0 text-[11px] text-zinc-400">
                    {item.sentAtLabel}
                  </span>
                </a>
              ) : (
                <div className="flex items-center gap-2 px-1 py-1.5 text-[13px] text-zinc-500">
                  {item.title}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasMore ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loading}
          className="mt-3 w-full rounded-lg bg-[#f1f3f5] py-2 text-[13px] font-medium"
        >
          {loading ? "Đang tải…" : "Xem thêm"}
        </button>
      ) : null}
    </div>
  );
}
