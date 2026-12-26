"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
} from "react";
import {
  ChevronLeft,
  Contact,
  BookUser,
  FileText,
  PanelRight,
  PanelLeftClose,
  PanelLeftOpen,
  Link2,
  Loader2,
  MessageSquare,
  Palette,
  Paperclip,
  Phone,
  PhoneMissed,
  Pin,
  QrCode,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Unplug,
  Users,
  Video,
  X,
} from "lucide-react";
import { DESK_SESSION_EXPIRED } from "@/lib/zalo-desk/session-error";
import { MultiSend } from "@/components/zalo/multi-send";
import { ConversationStatusMenu } from "./conversation-status-menu";
import {
  DeskComposerDock,
  type DeskComposerDockHandle,
  type DeskComposerSendPayload,
} from "./desk-composer-dock";
import { DeskPollCard, useDeskPolls } from "./desk-poll";
import { pollNotice, pollTimeline } from "@/lib/zalo-desk/polls";
import { DeskImage, MediaLightbox, type LightboxItem, type MediaPreview } from "./desk-media";
import { DeskMessageText } from "./desk-message-text";
import { DeskQuoteBanner, DeskSpecialCard, isDeskCardType } from "./desk-special-card";
import { type DeskSticker } from "./desk-sticker-panel";
import { DESK_TEXT_TOTAL_LIMIT, trimDeskSendPayload } from "@/lib/zalo-desk/split-text";
import { type DeskStyleRange } from "@/lib/zalo-desk/text-styles";
import { DeskOperatorProfileDialog } from "./desk-operator-profile-dialog";
import { ZaloDaySeparator } from "@/components/zalo/zalo-day-separator";
import { formatZaloDayLabel, zaloCalendarDayKey } from "@/lib/zalo/day-label";
import {
  DeskMessageHover,
  type DeskReactionIcon,
} from "./desk-message-hover";
import { readableName, type DeskMember } from "@/lib/zalo-desk/mentions";
import { stickerCdnUrl } from "@/lib/zalo-desk/sticker-url";
import { ConversationInfoPanel } from "@/components/zalo-desk/conversation-info-panel";
import { DeskFriendDirectory } from "./desk-friend-directory";
import { FriendBanner, FriendButton, FriendContext, FriendDialog, type FriendView } from "./desk-friends";
import { DeskThreadAvatar } from "@/components/zalo-desk/desk-thread-avatar";
import { ZaloDeskQrLogin } from "@/components/zalo-desk/zalo-desk-qr-login";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { useZaloDeskSocket } from "@/hooks/use-zalo-desk-socket";
import type {
  ZaloDeskAccountDto,
  ZaloDeskConversationDto,
  ZaloDeskMessageDto,
  ZaloDeskTypingPayload,
} from "@/lib/zalo-desk/realtime-events";
import { canManageZaloDeskGrants } from "@/lib/zalo-desk/access-client";
import { DESK_OPERATOR_COLORS, type DeskOperatorDto } from "@/lib/zalo-desk/operator-appearance";
import {
  listDeskAccountsForBranch,
  listPersonalDeskAccounts,
  matchDeskAccountForBranch,
  PERSONAL_DESK_LABEL,
  type ZaloDeskBranchSlot,
} from "@/lib/zalo-desk/branch-slot";
import { CHAT_ADD_ACCOUNT_EVENT } from "@/lib/chat-hub-events";
import { deskConversationSnippet, deskFriendNotice, formatDeskMessageBody, splitDeskFileBody } from "@/lib/zalo-desk/message-body";
import { deskPhoneMatches } from "@/lib/zalo-desk/phone-query";
import { invalidateCache, peekCache, setCache } from "@/lib/client-cache";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";

type ReplyQuote = {
  messageId: string;
  msgId: string;
  cliMsgId: string;
  fromId: string;
  fromName: string;
  body: string;
  sentAt: string;
};

const CONV_LIST_TTL_MS = 30_000;
const CONVERSATION_LOAD_ERROR = "Không tải được danh sách hội thoại. Vui lòng thử lại.";

/** Dedupes Strict Mode double-mount + concurrent refreshAccounts callers. */
let accountsInflight: Promise<ZaloDeskAccountDto[]> | null = null;

function convCacheKey(accountId: string) {
  return `zalo-desk:conv:${accountId}`;
}

type ContactDto = {
  id: string;
  zaloUserId: string;
  displayName: string;
  phone: string | null;
  pipelineStage: string;
  tags: string[];
  notes: string | null;
  updatedAt: string;
};

const STAGES = ["NEW", "CONTACTED", "INTERESTED", "CONVERTED", "LOST"] as const;

type Props = {
  userRole: string;
  canViewAccounts?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  /** Lock Desk to one campus nick slot (XVNT / NTL). */
  branchSlot?: ZaloDeskBranchSlot;
  /** Personal nick tab: only the signed-in user's own Zalo accounts. */
  personal?: boolean;
  /** Hub tab is on screen. Hidden keep-alive panels pause backup polls. */
  active?: boolean;
};

function formatConvTime(iso: string, preview?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Directory rows (no Desk messages yet) use epoch — hide fake times.
  if (!preview && d.getTime() < 86_400_000) return "";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayDiff = Math.round(
    (startToday.getTime() - startMsg.getTime()) / 86_400_000,
  );
  if (dayDiff === 0) {
    return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  }
  if (dayDiff === 1) return "Hôm qua";
  if (dayDiff < 7) {
    return d.toLocaleDateString("vi-VN", { weekday: "short" });
  }
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
}

function timelineSentAt(
  row:
    | { message: { sentAt: string } }
    | { poll: { createdAt: number }; notices: { sentAt: string }[] },
): string {
  if ("message" in row) return row.message.sentAt;
  if (row.notices[0]?.sentAt) return row.notices[0].sentAt;
  return row.poll.createdAt > 0 ? new Date(row.poll.createdAt).toISOString() : "";
}

function statusDotClass(status: string): string {
  if (status === "CONNECTED") return "bg-emerald-500";
  if (status === "PENDING_QR") return "bg-amber-400";
  if (status === "ERROR") return "bg-rose-500";
  return "bg-zinc-400";
}

function isVisualMedia(mediaType: string | null | undefined): boolean {
  return (
    mediaType === "sticker" ||
    mediaType === "image" ||
    mediaType === "gif" ||
    mediaType === "video" ||
    mediaType === "doodle"
  );
}

function zaloIdGte(left?: string | null, right?: string | null): boolean {
  if (!left || !right || !/^\d+$/.test(left) || !/^\d+$/.test(right)) return false;
  return BigInt(left) >= BigInt(right);
}

function outboundReceipt(
  message: ZaloDeskMessageDto,
  messages: ZaloDeskMessageDto[],
  conversation: ZaloDeskConversationDto,
): string | null {
  if (message.direction !== "OUT" || message.recalled) return null;
  const lastOut = [...messages].reverse().find((row) => row.direction === "OUT" && !row.recalled);
  if (lastOut?.id !== message.id) return null;
  if (zaloIdGte(conversation.peerSeenMsgId, message.zaloMsgId)) return "Đã xem";
  if (zaloIdGte(conversation.peerDeliveredMsgId, message.zaloMsgId)) return "Đã nhận";
  return "Đã gửi";
}

/** Pinned first (Zalo), then newest activity; id tie-break keeps order stable. */
function sortConversations(
  rows: ZaloDeskConversationDto[],
): ZaloDeskConversationDto[] {
  return [...rows].sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin !== 0) return pin;
    const t = b.updatedAt.localeCompare(a.updatedAt);
    if (t !== 0) return t;
    return b.id.localeCompare(a.id);
  });
}

function sortForwardConversations(
  rows: ZaloDeskConversationDto[],
): ZaloDeskConversationDto[] {
  return [...rows].sort((a, b) => {
    const t = b.updatedAt.localeCompare(a.updatedAt);
    if (t !== 0) return t;
    return b.id.localeCompare(a.id);
  });
}

function conversationNameMatches(
  row: ZaloDeskConversationDto,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    row.title.toLowerCase().includes(needle) ||
    (row.nickname || "").toLowerCase().includes(needle)
  );
}

function preferConversation(
  a: ZaloDeskConversationDto,
  b: ZaloDeskConversationDto,
): ZaloDeskConversationDto {
  // Prefer web-length thread ids over short phone ids when both claim the same thread.
  const aMobile = /^\d{6,14}$/.test(a.threadId);
  const bMobile = /^\d{6,14}$/.test(b.threadId);
  if (aMobile !== bMobile) return aMobile ? b : a;
  const byTime = b.updatedAt.localeCompare(a.updatedAt);
  if (byTime !== 0) return byTime > 0 ? b : a;
  return a.id >= b.id ? a : b;
}

function mergeConversations(
  prev: ZaloDeskConversationDto[],
  incoming: ZaloDeskConversationDto[],
): ZaloDeskConversationDto[] {
  const byId = new Map<string, ZaloDeskConversationDto>();
  for (const row of prev) byId.set(row.id, row);
  for (const row of incoming) {
    const existing = byId.get(row.id);
    if (existing && row.updatedAt < existing.updatedAt) continue;
    byId.set(row.id, {
      ...existing,
      ...row,
      // Keep prior pin flag when socket/upsert payloads omit it.
      pinned:
        typeof row.pinned === "boolean"
          ? row.pinned
          : (existing?.pinned ?? false),
      memberAvatarSample:
        row.memberAvatarSample?.length
          ? row.memberAvatarSample
          : existing?.memberAvatarSample,
    });
  }
  // Collapse phone-sync duplicates that share the same Zalo threadId.
  const byThread = new Map<string, ZaloDeskConversationDto>();
  for (const row of byId.values()) {
    const key = `${row.accountId}:${row.threadId}`;
    const cur = byThread.get(key);
    byThread.set(key, cur ? preferConversation(cur, row) : row);
  }
  return sortConversations([...byThread.values()]);
}

const MAX_PENDING_ATTACH = 10;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Initial / page size for thread history (infinite scroll up). */
const MSG_PAGE_SIZE = 40;
/** Soft cap in the open thread so React does not choke on huge merges. */
const MAX_MESSAGES_IN_VIEW = 300;

function mergeMessageRows(
  prev: ZaloDeskMessageDto[],
  incoming: ZaloDeskMessageDto[],
): ZaloDeskMessageDto[] {
  const map = new Map<string, ZaloDeskMessageDto>();
  for (const row of prev) map.set(row.id, row);
  for (const row of incoming) {
    const previous = map.get(row.id);
    const operator = row.operator ?? previous?.operator;
    const reactions = row.reactions ?? previous?.reactions;
    const meta = row.meta ?? previous?.meta;
    map.set(row.id, {
      ...row,
      operator,
      reactions,
      meta,
    });
  }
  return [...map.values()].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

function stickerIdFromMediaUrl(url: string | null | undefined): number | null {
  if (!url) return null;
  const match = /[?&]eid=(\d+)/i.exec(url);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function dropOptimisticStickers(
  rows: ZaloDeskMessageDto[],
  incoming: ZaloDeskMessageDto,
  pending: Map<string, number>,
): ZaloDeskMessageDto[] {
  if (incoming.direction !== "OUT" || incoming.mediaType !== "sticker") return rows;
  const incomingId = stickerIdFromMediaUrl(incoming.mediaUrl);
  return rows.filter((row) => {
    if (!row.id.startsWith("local-sticker-")) return true;
    const pendingId = pending.get(row.id);
    if (incomingId != null && pendingId === incomingId) {
      pending.delete(row.id);
      return false;
    }
    return pendingId != null;
  });
}

function trimMessagesWindow(
  rows: ZaloDeskMessageDto[],
  keepNewest: boolean,
): ZaloDeskMessageDto[] {
  if (rows.length <= MAX_MESSAGES_IN_VIEW) return rows;
  return keepNewest
    ? rows.slice(rows.length - MAX_MESSAGES_IN_VIEW)
    : rows.slice(0, MAX_MESSAGES_IN_VIEW);
}

type PendingAttach = {
  id: string;
  file: File;
  url: string;
};

function mediaLimitBytes(file: File): number {
  const mime = (file.type || "").toLowerCase();
  if (mime.startsWith("video/")) return MAX_VIDEO_BYTES;
  if (mime.startsWith("image/")) return MAX_IMAGE_BYTES;
  return MAX_FILE_BYTES;
}

function MediaMissingCard({
  mediaType,
  body,
}: {
  mediaType: string;
  body: string;
}) {
  const label =
    mediaType === "image" || mediaType === "gif"
      ? "Ảnh"
      : mediaType === "video"
        ? "Ảnh/video"
        : mediaType === "sticker"
          ? "Sticker"
          : mediaType === "voice"
            ? "Tin thoại"
            : "Tệp";
  return (
    <div className="flex min-w-[160px] max-w-[240px] items-center gap-2.5 rounded-xl bg-[#f0f2f5] px-3 py-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white text-[var(--zd-blue)] shadow-sm">
        {mediaType === "video" ? (
          <Video className="h-4 w-4" />
        ) : mediaType === "sticker" ? (
          <span className="text-[16px]">☺</span>
        ) : (
          <FileText className="h-4 w-4" />
        )}
      </span>
      <div className="min-w-0">
        <div className="truncate text-[13px] font-medium text-[#081c36]">
          {mediaType === "file" && body && !body.startsWith("[") ? body : label}
        </div>
        <div className="text-[11px] text-zinc-500">
          Không có bản tải được từ Zalo
        </div>
      </div>
    </div>
  );
}

function formatMessage(message: ZaloDeskMessageDto) {
  const fromPhone = !message.mediaType && !message.mediaUrl && !message.zaloMsgId && message.cliMsgId;
  return formatDeskMessageBody(message.body, fromPhone ? "phone-sync" : message.mediaType ?? undefined);
}

function CallMessageCard({
  body,
  outbound,
}: {
  body: string;
  outbound?: boolean;
}) {
  const { call } = formatDeskMessageBody(body, "call");
  const kind = call?.kind ?? "zalo";
  const [label, duration] = (call?.label || "Cuộc gọi Zalo").split(" · ");
  const Icon =
    kind === "missed" ? PhoneMissed : kind === "video" ? Video : Phone;
  const tone =
    kind === "missed"
      ? "text-rose-600"
      : outbound
        ? "text-[var(--zd-blue)]"
        : "text-emerald-600";
  return (
    <div className="flex max-w-full items-center gap-2 py-1">
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/80 ${tone}`}
      >
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-[#081c36]">{label}</div>
        <div className="text-xs text-slate-600 tabular-nums">
          {outbound ? "Gọi đi" : "Gọi đến"}{duration ? ` · ${duration}` : ""}
        </div>
      </div>
    </div>
  );
}

function MessageMedia({
  mediaType,
  mediaUrl,
  body,
  localPreview,
  onPreview,
  bare,
}: {
  mediaType: string | null;
  mediaUrl: string | null;
  body: string;
  localPreview?: string | null;
  onPreview?: (item: LightboxItem) => void;
  /** Photo/video without chat-bubble chrome (Zalo-style). */
  bare?: boolean;
}) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (mediaType === "call") {
    return <CallMessageCard body={body} />;
  }

  const candidate = localPreview || mediaUrl;
  const src = candidate && candidate !== brokenUrl && /^(https?:\/\/|blob:)/i.test(candidate)
    ? candidate : null;
  if (!src) {
    if (
      mediaType === "sticker" ||
      mediaType === "image" ||
      mediaType === "gif" ||
      mediaType === "video" ||
      mediaType === "file" ||
      mediaType === "voice"
    ) {
      return <MediaMissingCard mediaType={mediaType} body={body} />;
    }
    return null;
  }

  const round = bare ? "rounded-[10px]" : "rounded-lg";

  if (mediaType === "sticker") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt="Sticker"
        onError={() => setBrokenUrl(src)}
        className="h-[120px] w-[120px] object-contain"
        referrerPolicy="no-referrer"
        loading="lazy"
      />
    );
  }

  if (mediaType === "image" || mediaType === "gif") {
    return (
      <button
        type="button"
        className="block max-w-full text-left"
        title="Xem ảnh"
        onClick={() =>
          onPreview?.({ url: src, title: body || "Ảnh", kind: "image" })
        }
      >
        <DeskImage key={src}
          src={src}
          alt={body || "Ảnh"}
          onError={() => setBrokenUrl(src)}
          className={`max-h-[320px] max-w-full object-cover ${round}`}
          loading="lazy"
        />
      </button>
    );
  }

  if (mediaType === "video") {
    return (
      <button
        type="button"
        className="relative block max-w-full text-left"
        title="Xem video"
        onClick={() =>
          onPreview?.({ url: src, title: body || "Video", kind: "video" })
        }
      >
        <video
          src={src}
          onError={() => setBrokenUrl(src)}
          className={`max-h-[320px] max-w-full bg-black ${round}`}
          preload="metadata"
          muted
        />
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-black/50 text-[15px] font-semibold text-white">
            ▶
          </span>
        </span>
      </button>
    );
  }

  if (mediaType === "voice") {
    return <audio src={src} onError={() => setBrokenUrl(src)} controls className="max-w-full" preload="metadata" />;
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="inline-flex max-w-full items-center gap-2 rounded-xl bg-[#f0f2f5] px-3 py-2.5 text-[13px] text-[#081c36] hover:bg-[#e8eaed]"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white text-[var(--zd-blue)] shadow-sm">
        <FileText className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{body || "Tệp đính kèm"}</span>
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--zd-blue)]">
          <Link2 className="h-3 w-3" />
          Tải xuống
        </span>
      </span>
    </a>
  );
}

export function ZaloDeskApp({ userRole, branchSlot, personal = false, canViewAccounts, canCreate = false, canEdit = false, canDelete = false, active = true }: Props) {
  const isAdmin = canManageZaloDeskGrants(userRole);
  const [accounts, setAccounts] = useState<ZaloDeskAccountDto[]>([]);
  const [accountsReady, setAccountsReady] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const branchBootRef = useRef(false);
  const [friendDialog, setFriendDialog] = useState<{ accountId: string; conversationId: string | null; view: FriendView } | null>(null);
  const [friendRevision, setFriendRevision] = useState(0);
  const [conversations, setConversations] = useState<ZaloDeskConversationDto[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ZaloDeskMessageDto[]>([]);
  const [replyQuote, setReplyQuote] = useState<ReplyQuote | null>(null);
  const [operatorProfileOpen, setOperatorProfileOpen] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<ZaloDeskMessageDto | null>(null);
  const [forwardTargets, setForwardTargets] = useState<Set<string>>(new Set());
  const [forwardSearch, setForwardSearch] = useState("");
  const [forwardConversations, setForwardConversations] = useState<
    ZaloDeskConversationDto[]
  >([]);
  const [forwardListLoading, setForwardListLoading] = useState(false);
  const forwardListRequest = useRef(0);
  const [msgActionBusy, setMsgActionBusy] = useState(false);
  const [peerTyping, setPeerTyping] = useState<ZaloDeskTypingPayload | null>(null);
  const typingSentAt = useRef(0);
  const typingClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loginBootRef = useRef(false);
  const [tab, setTab] = useState<"chat" | "friends" | "crm">("chat");
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [nickPanelOpen, setNickPanelOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [memberById, setMemberById] = useState<Map<string, DeskMember>>(
    () => new Map(),
  );
  const [localMediaPreview, setLocalMediaPreview] = useState<
    Record<string, string>
  >({});
  const [pendingAttaches, setPendingAttaches] = useState<PendingAttach[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<MediaPreview | null>(null);

  const [senderAvatars, setSenderAvatars] = useState<
    Record<string, string | null>
  >({});
  const [memberAvatarSample, setMemberAvatarSample] = useState<string[]>([]);
  const [memberAvatarsByConv, setMemberAvatarsByConv] = useState<
    Record<string, string[]>
  >({});
  const [memberCountByConv, setMemberCountByConv] = useState<
    Record<string, number>
  >({});
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const missingGroupMedia = useRef(false);
  const currentConversation = useRef<string | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const stickToBottomRaf = useRef(0);
  const stickToBottomPendingRef = useRef(false);
  const selectedThreadKeyRef = useRef<{
    threadId: string;
    title: string;
  } | null>(null);
  const composerRef = useRef<DeskComposerDockHandle | null>(null);

  function scheduleStickMessagesToBottom() {
    if (!stickToBottomRef.current) return;
    stickToBottomPendingRef.current = true;
    if (stickToBottomRaf.current) return;
    stickToBottomRaf.current = window.requestAnimationFrame(() => {
      stickToBottomRaf.current = 0;
      stickToBottomPendingRef.current = false;
      if (!stickToBottomRef.current) return;
      const list = messagesScrollRef.current;
      if (list) list.scrollTop = list.scrollHeight;
    });
  }
  const optimisticStickers = useRef(new Map<string, number>());
  const seededMembersRef = useRef<{
    conversationId: string;
    rows: DeskMember[];
    more: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const friendsSyncedFor = useRef<string | null>(null);
  const listRequest = useRef(0);
  const listSyncedAtRef = useRef<string | null>(null);
  const hadConvQueryRef = useRef(false);
  const dragDepthRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const hubActiveRef = useRef(active);
  hubActiveRef.current = active;
  const hubWasActive = useRef(active);

  const slotAccounts = useMemo(() => {
    if (personal) return listPersonalDeskAccounts(accounts);
    if (!branchSlot) return accounts;
    return listDeskAccountsForBranch(accounts, branchSlot);
  }, [accounts, branchSlot, personal]);
  const canAddAccount = personal ? Boolean(canCreate) : Boolean(canCreate && isAdmin);

  const selectedAccount =
    (selectedAccountId
      ? accounts.find((a) => a.id === selectedAccountId)
      : null) ??
    slotAccounts[0] ??
    null;
  const selectedConv = conversations.find((c) => c.id === selectedConvId) ?? null;
  const groupId = selectedConv?.threadType === "GROUP" ? selectedConv.id : null;
  const deskRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [panelPreference, setPanelPreference] = useState<boolean | null>(null);
  const infoOpen = panelPreference ?? wide;
  const needMemberNames = useMemo(() => Boolean(groupId && messages.some(m => m.body.includes("@"))), [groupId, messages]);
  const names = useMemo(() => groupId ? [...new Set([
    "all", "mọi người",
    ...messages.map(m => readableName(m.fromName)),
    ...Array.from(memberById.values(), m => readableName(m.displayName)),
  ].filter(Boolean))] : [], [groupId, messages, memberById]);
  const [conversationFilter, setConversationFilter] = useState<"all" | "unread" | "unresolved">("all");
  const [loadingUnresolved, setLoadingUnresolved] = useState(false);
  const changesDuringLoad = useRef<Set<string> | null>(null);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [dismissedSync, setDismissedSync] = useState<string | null>(null);
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 1000));
    observer.observe(desk);
    return () => observer.disconnect();
  }, [selectedConvId, accountsReady, selectedAccount?.status]);
  const accountOnline = selectedAccount?.status === "CONNECTED";
  const polls = useDeskPolls(accountOnline ? groupId : null);
  const [openBoard, setOpenBoard] = useState<string | null>(null);
  const timeline = useMemo(() => pollTimeline(messages, polls.items), [messages, polls.items]);
  const friendNotices = useMemo(() => {
    const notices = new Map<string, string>();
    if (selectedConv?.threadType === "USER") {
      for (const message of messages) {
        const notice = deskFriendNotice(message, selectedConv.title);
        if (notice) notices.set(message.id, notice);
      }
    }
    return notices;
  }, [messages, selectedConv?.threadType, selectedConv?.title]);
  const selectedOwnId = selectedAccount?.zaloOwnId;
  useEffect(() => { setFriendDialog(null); }, [selectedAccountId, selectedConvId, selectedOwnId, active]);
  const phoneSyncPhase = selectedAccount?.phoneSyncPhase;
  const syncKey = `${selectedAccount?.id}:${selectedAccount?.lastPhoneSyncAt}:${phoneSyncPhase}`;
  const phoneSyncEmpty =
    phoneSyncPhase === "done"
      ? selectedAccount?.phoneSyncInserted === 0 && !selectedAccount.phoneSyncUpdated
      : !phoneSyncPhase && selectedAccount?.lastPhoneSyncInserted === 0;
  const hasConnectedAccount = slotAccounts.some(
    (a) => a.status === "CONNECTED",
  );
  const expired = selectedAccount?.status === "ERROR" && selectedAccount.lastError === DESK_SESSION_EXPIRED;
  const showLoginGate = accountsReady && !hasConnectedAccount && !expired;

  function clearPendingAttaches() {
    setPendingAttaches((prev) => {
      for (const item of prev) {
        if (item.url) URL.revokeObjectURL(item.url);
      }
      return [];
    });
  }

  function removePendingAttach(id: string) {
    setPendingAttaches((prev) => {
      const hit = prev.find((p) => p.id === id);
      if (hit?.url) URL.revokeObjectURL(hit.url);
      return prev.filter((p) => p.id !== id);
    });
  }

  function addPendingFiles(files: File[] | FileList | null | undefined) {
    if (!files || (files as FileList | File[]).length === 0) return;
    const list = Array.from(files as FileList | File[]);
    const rejected: string[] = [];
    setPendingAttaches((prev) => {
      const next = [...prev];
      for (const file of list) {
        if (next.length >= MAX_PENDING_ATTACH) {
          rejected.push(`Tối đa ${MAX_PENDING_ATTACH} tệp mỗi lần gửi`);
          break;
        }
        if (!file || file.size <= 0) continue;
        const limit = mediaLimitBytes(file);
        if (file.size > limit) {
          rejected.push(
            `${file.name || "file"} vượt quá ${Math.round(limit / (1024 * 1024))}MB`,
          );
          continue;
        }
        const url =
          file.type.startsWith("image/") || file.type.startsWith("video/")
            ? URL.createObjectURL(file)
            : "";
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          url,
        });
      }
      return next;
    });
    if (rejected.length > 0) {
      setError(rejected[0] ?? "Không thêm được tệp");
    }
  }

  function clearConversationUi() {
    listRequest.current++;
    setFriendDialog(null);
    setConversations([]);
    setSelectedConvId(null);
    setMessages([]);
    setPeerTyping(null);
    setPanelPreference(null);
    setSenderAvatars({});
    setMemberAvatarSample([]);
    setMemberAvatarsByConv({});
    friendsSyncedFor.current = null;
    listSyncedAtRef.current = null;
    clearPendingAttaches();
  }

  const patchConversation = useCallback((row: ZaloDeskConversationDto) => {
    setConversations((prev) => mergeConversations(prev, [row]));
  }, []);

  function applySentConversation(row?: ZaloDeskConversationDto) {
    if (!row) return;
    invalidateCache(convCacheKey(row.accountId));
    setConversations(prev => prev.some(c => c.accountId === row.accountId)
      ? mergeConversations(prev, [row]) : prev);
    if (!row.unread) refreshSidebarNotices();
  }

  async function toggleUnresolved(row: ZaloDeskConversationDto) {
    try {
      const response = await fetch(`/api/zalo-desk/conversations/${encodeURIComponent(row.id)}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setUnresolved", unresolved: !row.unresolved }),
      });
      if (!response.ok) throw new Error();
      const { conversation } = await response.json();
      changesDuringLoad.current?.add(row.id);
      invalidateCache(convCacheKey(row.accountId));
      setConversations(prev => prev.map(c => c.id === row.id
        ? { ...c, unresolved: conversation.unresolved } : c));
    } catch {
      setError("Không thể cập nhật trạng thái hội thoại. Vui lòng thử lại.");
    }
  }

  // Include marked threads older than the first page, without moving the sync watermark.
  useEffect(() => {
    if (conversationFilter !== "unresolved" || !selectedAccountId || !active || (!accountOnline && !expired)) return;
    const controller = new AbortController();
    const changed = new Set<string>();
    changesDuringLoad.current = changed;
    const query = new URLSearchParams({ accountId: selectedAccountId, unresolved: "1" });
    setLoadingUnresolved(true);
    async function loadMarked() {
      const rows: ZaloDeskConversationDto[] = [];
      while (!controller.signal.aborted) {
        const res = await fetch(`/api/zalo-desk/conversations?${query}`, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const page = await res.json();
        rows.push(...page.conversations);
        if (!page.next) break;
        query.set("afterId", page.next);
      }
      if (controller.signal.aborted) return;
      // Reconcile stale marks after reconnecting, keeping live changes made during pagination.
      const markedIds = new Set(rows.map(row => row.id));
      setConversations(prev => {
        const currentIds = new Set(prev.map(row => row.id));
        const current = prev.map(row => {
          if (changed.has(row.id) || row.accountId !== selectedAccountId) return row;
          const unresolved = markedIds.has(row.id);
          return row.unresolved === unresolved ? row : { ...row, unresolved };
        });
        return mergeConversations(current, rows.filter(row => !currentIds.has(row.id) && !changed.has(row.id)));
      });
    }
    void loadMarked().catch(() => {
      if (!controller.signal.aborted) setError("Không tải được danh sách chưa giải quyết.");
    }).finally(() => {
      if (!controller.signal.aborted) {
        changesDuringLoad.current = null;
        setLoadingUnresolved(false);
      }
    });
    return () => {
      changesDuringLoad.current = null;
      controller.abort();
    };
  }, [conversationFilter, selectedAccountId, active, accountOnline, expired]);

  // Server-side search (q=) — keep local filter as instant fallback while typing.
  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.nickname || "").toLowerCase().includes(q) ||
            (c.preview || "").toLowerCase().includes(q) ||
            c.threadId.includes(q) ||
            deskPhoneMatches(c.phone, q),
        )
      : conversations;
    // Hide same-name group twins until the server fold finishes.
    const seen = new Map<string, ZaloDeskConversationDto>();
    const out: ZaloDeskConversationDto[] = [];
    for (const row of base) {
      if (row.threadType !== "GROUP") {
        out.push(row);
        continue;
      }
      const key = row.title.trim().toLowerCase();
      if (!key || key === row.threadId.trim().toLowerCase()) {
        out.push(row);
        continue;
      }
      const cur = seen.get(key);
      if (!cur) {
        seen.set(key, row);
        out.push(row);
        continue;
      }
      const curStub = !cur.preview?.trim();
      const nextStub = !row.preview?.trim();
      const preferNext =
        (curStub && !nextStub) ||
        (curStub === nextStub && row.updatedAt > cur.updatedAt);
      if (!preferNext) {
        if (row.pinned && !cur.pinned) {
          const idx = out.findIndex((item) => item.id === cur.id);
          if (idx >= 0) out[idx] = { ...cur, pinned: true };
        }
        continue;
      }
      const idx = out.findIndex((item) => item.id === cur.id);
      if (idx >= 0) out[idx] = { ...row, pinned: Boolean(row.pinned || cur.pinned) };
      seen.set(key, row);
    }
    if (conversationFilter === "unread") return out.filter(c => c.unread > 0);
    if (conversationFilter === "unresolved") return out.filter(c => c.unresolved);
    return out;
  }, [conversations, search, conversationFilter]);

  const refreshAccounts = useCallback(async () => {
    if (!accountsInflight) {
      accountsInflight = (async () => {
        const res = await fetch("/api/zalo-desk/accounts", {
          credentials: "include",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.code || "LOAD_ACCOUNTS_FAILED");
        return data.accounts as ZaloDeskAccountDto[];
      })().finally(() => {
        accountsInflight = null;
      });
    }
    const list = await accountsInflight;
    setAccounts(prev => list.map(row => {
      const current = prev.find(a => a.id === row.id);
      return current && current.updatedAt > row.updatedAt ? current : row;
    }));
    return list;
  }, []);

  const refreshConversations = useCallback(
    async (
      accountId: string,
      opts?: { syncFriends?: boolean; q?: string; replace?: boolean },
    ) => {
      const requestId = ++listRequest.current;
      const syncFriends = Boolean(opts?.syncFriends);
      const q = opts?.q?.trim() || "";
      const replace = Boolean(opts?.replace) || Boolean(q) || syncFriends;
      const since = !replace && !q ? listSyncedAtRef.current : null;
      const qs = new URLSearchParams({
        accountId,
        // Keep the first paint small — 200 avatars + media storm congests
        // the browser connection pool (and DevTools "Finish" time).
        take: since ? "200" : "80",
        ...(syncFriends ? { syncFriends: "1" } : {}),
        ...(q ? { q } : {}),
        ...(since ? { since } : {}),
      });
      const res = await fetch(`/api/zalo-desk/conversations?${qs}`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (requestId !== listRequest.current) return;
      if (!res.ok || !Array.isArray(data?.conversations)) {
        throw new Error(data?.code || CONVERSATION_LOAD_ERROR);
      }
      setError(current => current === CONVERSATION_LOAD_ERROR ? null : current);
      if (data.sessionExpired) {
        setAccounts(prev => prev.map(a => a.id === accountId && a.status === "CONNECTED"
          ? { ...a, status: "ERROR", lastError: DESK_SESSION_EXPIRED } : a));
      }
      const rows = (data.conversations ?? []) as ZaloDeskConversationDto[];
      if (!q && typeof data.syncedAt === "string" && data.syncedAt) {
        if (
          !listSyncedAtRef.current ||
          data.syncedAt > listSyncedAtRef.current
        ) {
          listSyncedAtRef.current = data.syncedAt;
        }
      }
      setConversations((prev) => {
        const next =
          replace || !since
            ? mergeConversations(prev.filter(c => c.accountId === accountId &&
                (c.unresolved || c.id === currentConversation.current)), rows)
            : sortConversations(mergeConversations(prev, rows));
        if (!q && selectedOwnId) {
          setCache(convCacheKey(accountId), { ownId: selectedOwnId, rows: next }, CONV_LIST_TTL_MS);
        }
        return next;
      });
      if (syncFriends) friendsSyncedFor.current = accountId;
    },
    [selectedOwnId],
  );

  const loadForwardConversations = useCallback(
    async (accountId: string, q: string) => {
      const requestId = ++forwardListRequest.current;
      setForwardListLoading(true);
      try {
        const qs = new URLSearchParams({
          accountId,
          take: "300",
          ...(q.trim() ? { q: q.trim() } : {}),
        });
        const res = await fetch(`/api/zalo-desk/conversations?${qs}`, {
          credentials: "include",
        });
        const data = await res.json();
        if (requestId !== forwardListRequest.current) return;
        if (!res.ok) throw new Error(data.code || "LOAD_CONV_FAILED");
        const rows = (data.conversations ?? []) as ZaloDeskConversationDto[];
        setForwardConversations(sortForwardConversations(rows));
      } catch {
        if (requestId !== forwardListRequest.current) return;
      } finally {
        if (requestId === forwardListRequest.current) {
          setForwardListLoading(false);
        }
      }
    },
    [],
  );

  const closeForwardDialog = useCallback(() => {
    forwardListRequest.current += 1;
    setForwardMsg(null);
    setForwardTargets(new Set());
    setForwardSearch("");
    setForwardConversations([]);
    setForwardListLoading(false);
  }, []);

  const forwardRows = useMemo(() => {
    return sortForwardConversations(
      forwardConversations.filter(
        (c) =>
          c.id !== selectedConvId &&
          conversationNameMatches(c, forwardSearch),
      ),
    );
  }, [forwardConversations, forwardSearch, selectedConvId]);

  useEffect(() => {
    if (!forwardMsg || !selectedAccountId) return;
    const q = forwardSearch.trim();
    const timer = window.setTimeout(() => {
      void loadForwardConversations(selectedAccountId, q);
    }, q ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [
    forwardMsg,
    forwardSearch,
    selectedAccountId,
    loadForwardConversations,
  ]);

  useEffect(() => {
    if (!selectedAccountId || !accountOnline) return;
    const q = search.trim();
    if (!q && !hadConvQueryRef.current) return;
    hadConvQueryRef.current = Boolean(q);
    const t = window.setTimeout(() => {
      void refreshConversations(selectedAccountId, {
        syncFriends: false,
        q: q || undefined,
        replace: true,
      }).catch(() => undefined);
    }, q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [search, selectedAccountId, accountOnline, refreshConversations]);

  const applySenderAvatars = useCallback((raw: unknown) => {
    if (!raw || typeof raw !== "object") return;
    const incoming = raw as Record<string, string | null>;
    setSenderAvatars((prev) => {
      const next = { ...prev };
      for (const [id, url] of Object.entries(incoming)) {
        if (url || next[id] == null) next[id] = url;
      }
      return next;
    });
  }, []);

  const refreshMessages = useCallback(
    async (
      conversationId: string,
      opts?: { soft?: boolean },
    ) => {
      const soft = Boolean(opts?.soft);
      if (!soft) setMessagesLoading(true);
      try {
        const qs = new URLSearchParams({ take: String(MSG_PAGE_SIZE) });
        const res = await fetch(
          `/api/zalo-desk/conversations/${conversationId}/messages?${qs}`,
          { credentials: "include" },
        );
        const data = await res.json().catch(() => null);
        if (currentConversation.current !== conversationId) return;
        if (res.status === 404) {
          // Phone-sync remap deleted this row — drop stale selection.
          setSelectedConvId((cur) => (cur === conversationId ? null : cur));
          setMessages([]);
          setHasMoreOlder(false);
          return;
        }
        if (!res.ok) throw new Error(data?.code || "LOAD_MSG_FAILED");
        const rows = (data?.messages ?? []) as ZaloDeskMessageDto[];
        missingGroupMedia.current = rows.some(m => (m.mediaType && m.mediaType !== "call" && !m.mediaUrl) || m.body === "[media]");
        const hasMore = Boolean(data?.hasMore) || rows.length >= MSG_PAGE_SIZE;
        if (soft) {
          setMessages((prev) =>
            trimMessagesWindow(
              mergeMessageRows(prev, rows),
              stickToBottomRef.current,
            ),
          );
          if (hasMore) setHasMoreOlder(true);
        } else {
          setMessages(rows);
          setHasMoreOlder(hasMore);
          stickToBottomRef.current = true;
        }
        applySenderAvatars(data?.senderAvatars);
        if (data?.unreadCleared) refreshSidebarNotices();
      } finally {
        if (!soft) setMessagesLoading(false);
      }
    },
    [applySenderAvatars],
  );

  const loadOlderMessages = useCallback(async () => {
    if (!selectedConvId || loadingOlderRef.current || !hasMoreOlder) return;
    const oldest = messages[0];
    if (!oldest?.sentAt) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const scroller = messagesScrollRef.current;
    const prevHeight = scroller?.scrollHeight ?? 0;
    const prevTop = scroller?.scrollTop ?? 0;
    try {
      const qs = new URLSearchParams({
        take: String(MSG_PAGE_SIZE),
        before: oldest.sentAt,
      });
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/messages?${qs}`,
        { credentials: "include" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.code || "LOAD_MSG_FAILED");
      const rows = (data?.messages ?? []) as ZaloDeskMessageDto[];
      if (currentConversation.current !== selectedConvId) return;
      setHasMoreOlder(
        Boolean(data?.hasMore) || rows.length >= MSG_PAGE_SIZE,
      );
      setMessages((prev) => mergeMessageRows(rows, prev));
      applySenderAvatars(data?.senderAvatars);
      requestAnimationFrame(() => {
        const el = messagesScrollRef.current;
        if (!el) return;
        el.scrollTop = el.scrollHeight - prevHeight + prevTop;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "LOAD_MSG_FAILED");
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [selectedConvId, hasMoreOlder, messages, applySenderAvatars]);

  function selectConversation(row: ZaloDeskConversationDto) {
    selectedThreadKeyRef.current = {
      threadId: row.threadId,
      title: row.title,
    };
    setSelectedConvId(row.id);
  }

  const refreshContacts = useCallback(async () => {
    const res = await fetch("/api/zalo-desk/contacts?take=80", {
      credentials: "include",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.code || "LOAD_CONTACTS_FAILED");
    setContacts(data.contacts);
  }, []);

  const [requestingSync, setRequestingSync] = useState(false);
  const syncingPhone = requestingSync || phoneSyncPhase === "awaiting_confirm" ||
    phoneSyncPhase === "packaging" || phoneSyncPhase === "importing";

  async function requestPhoneSync() {
    if (!selectedAccountId || !accountOnline || syncingPhone) return;
    setRequestingSync(true);
    setError(null);
    try {
      const res = await fetch(`/api/zalo-desk/accounts/${selectedAccountId}/phone-sync`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json().catch(() => null);
      if (data?.reason === "disabled") {
        setError("Đồng bộ điện thoại đang tắt.");
      } else if (res.status === 409 || data?.reason === "not_connected") {
        setError("Zalo chưa kết nối xong. Vui lòng thử đồng bộ lại sau vài giây.");
      } else if (!data?.account || (!res.ok && !data.account.phoneSyncDetail)) {
        setError("Không thể gửi yêu cầu đồng bộ đến Zalo.");
      }
      if (data?.account) {
        setAccounts(prev => prev.map(a => a.id === data.account.id && a.updatedAt <= data.account.updatedAt
          ? data.account : a));
      }
    } catch {
      setError("Không thể gửi yêu cầu đồng bộ đến Zalo.");
    } finally {
      setRequestingSync(false);
    }
  }

  // Poll the selected account too: a QR scan or completion push can be missed
  // while Socket.IO is reconnecting. Never trigger another phone prompt here.
  const syncPending = syncingPhone || selectedAccount?.historyCatchUpRunning;
  useEffect(() => {
    if (!selectedAccountId || !accountOnline) return;
    const check = () => {
      if (hubActiveRef.current && document.visibilityState === "visible") {
        void refreshAccounts().catch(() => undefined);
      }
    };
    const timer = window.setInterval(check, syncPending ? 10_000 : 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [accountOnline, selectedAccountId, syncPending, refreshAccounts]);

  const previousSync = useRef<ZaloDeskAccountDto | null>(null);
  useEffect(() => {
    const prev = previousSync.current;
    previousSync.current = selectedAccount;
    if (!selectedAccount || !accountOnline || prev?.id !== selectedAccount.id ||
        prev.zaloOwnId !== selectedOwnId) return;
    const finished = prev.lastCatchUpAt !== selectedAccount.lastCatchUpAt ||
      prev.lastPhoneSyncAt !== selectedAccount.lastPhoneSyncAt ||
      (prev.historyCatchUpRunning && !selectedAccount.historyCatchUpRunning) ||
      (prev.phoneSyncPhase === "importing" && phoneSyncPhase !== "importing");
    if (!finished) return;
    // Bulk history writes are silent, and a phone import can remap thread IDs.
    invalidateCache(convCacheKey(selectedAccount.id));
    void refreshConversations(selectedAccount.id, {
      replace: true, q: search.trim(),
    }).catch(() => undefined);
    if (selectedConvId) {
      void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
    }
  }, [selectedAccount, accountOnline, selectedOwnId, phoneSyncPhase, selectedConvId, search, refreshConversations, refreshMessages]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let list = await refreshAccounts();
        if (cancelled) return;
        if (branchSlot) {
          let matched = matchDeskAccountForBranch(list, branchSlot);
          if (!matched && isAdmin && canCreate && !branchBootRef.current) {
            branchBootRef.current = true;
            const created = await createAccountForBranch(branchSlot);
            if (cancelled) return;
            if (created) {
              list = [created, ...list.filter((a) => a.id !== created.id)];
              setAccounts(list);
              matched = created;
            }
          }
          if (matched) {
            setSelectedAccountId(matched.id);
          } else {
            setError(
              `Chưa có nick ${branchSlot}. Liên hệ Admin để tạo tài khoản dùng chung.`,
            );
          }
        } else {
          const pool = personal ? listPersonalDeskAccounts(list) : list;
          const connected = pool.find((a) => a.status === "CONNECTED");
          const pick = connected ?? pool[0];
          if (pick) {
            setSelectedAccountId((prev) => prev ?? pick.id);
          }
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "LOAD_FAILED");
        }
      } finally {
        if (!cancelled) setAccountsReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchSlot, personal]);

  useEffect(() => {
    if (!selectedAccountId || (!accountOnline && !expired)) {
      clearConversationUi();
      return;
    }
    if (expired) {
      friendsSyncedFor.current = null;
      setError(null);
    }
    const needFriendSync = accountOnline && friendsSyncedFor.current !== selectedAccountId;
    listSyncedAtRef.current = null;
    const cached = peekCache<{ ownId: string; rows: ZaloDeskConversationDto[] }>(
      convCacheKey(selectedAccountId),
    );
    if (selectedOwnId && cached?.ownId === selectedOwnId) {
      setConversations(sortConversations(cached.rows));
    } else {
      setConversations([]);
      setSelectedConvId(null);
    }
    void refreshConversations(selectedAccountId, {
      syncFriends: needFriendSync,
    }).catch(() => setError(CONVERSATION_LOAD_ERROR));
    // Backup poll: DB only — never re-sync friends (prevents list reshuffle).
    const t = window.setInterval(() => {
      if (!hubActiveRef.current || document.visibilityState !== "visible") return;
      void refreshConversations(selectedAccountId, {
        syncFriends: false,
      }).catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clear helpers are stable enough per render
  }, [selectedAccountId, selectedOwnId, accountOnline, expired, refreshConversations]);

  useEffect(() => {
    const becameActive = active && !hubWasActive.current;
    hubWasActive.current = active;
    if (!becameActive) return;
    void refreshAccounts().catch(() => undefined);
    if (selectedAccountId && (accountOnline || expired)) {
      void refreshConversations(selectedAccountId, { syncFriends: false }).catch(() => undefined);
    }
    if (selectedConvId) {
      void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
    }
  }, [
    active,
    refreshAccounts,
    refreshConversations,
    refreshMessages,
    selectedAccountId,
    accountOnline,
    expired,
    selectedConvId,
  ]);

  useEffect(() => {
    currentConversation.current = selectedConvId;
    setLightbox(null);
    setReplyQuote(null);
    closeForwardDialog();
    setMemberById(new Map());
    optimisticStickers.current.clear();
    seededMembersRef.current = null;
    composerRef.current?.clear();
    setMessages([]);
    setPeerTyping(null);
    clearPendingAttaches();
    setSenderAvatars({});
    setMemberAvatarSample([]);
    setDragOver(false);
    dragDepthRef.current = 0;
    setHasMoreOlder(false);
    setLoadingOlder(false);
    loadingOlderRef.current = false;
    if (!selectedConvId) {
      setMessages([]);
      setPanelPreference(null);
      setMessagesLoading(false);
      return;
    }
    void refreshMessages(selectedConvId).catch((e) =>
      setError(e instanceof Error ? e.message : "LOAD_MSG_FAILED"),
    );
    // Soft re-fetch after background group cloud history finishes writing.
    const soft = window.setTimeout(() => {
      void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
    }, 2_400);
    // A cloud retry can finish after the first tail refresh.
    const retry = window.setTimeout(() => {
      if (!missingGroupMedia.current || !groupId) return;
      void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
    }, 15_000);
    // One more check after the 30-second store cache expires.
    const recheck = window.setTimeout(() => {
      if (!missingGroupMedia.current || !groupId || !hubActiveRef.current || document.visibilityState !== "visible") return;
      void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
    }, 45_000);
    return () => {
      window.clearTimeout(recheck);
      window.clearTimeout(soft);
      window.clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on conversation switch
  }, [selectedConvId, groupId, refreshMessages]);

  // Phone-sync remap deletes conversation rows — rebind selection by thread/title.
  useEffect(() => {
    if (!selectedConvId) return;
    if (conversations.some((c) => c.id === selectedConvId)) return;
    const key = selectedThreadKeyRef.current;
    const remapped =
      (key?.threadId
        ? conversations.find((c) => c.threadId === key.threadId)
        : null) ||
      (key?.title
        ? conversations.find((c) => c.title === key.title)
        : null);
    if (remapped) {
      selectedThreadKeyRef.current = {
        threadId: remapped.threadId,
        title: remapped.title,
      };
      setSelectedConvId(remapped.id);
      return;
    }
    setSelectedConvId(null);
    setMessages([]);
  }, [conversations, selectedConvId]);

  useEffect(() => {
    if (tab !== "crm") return;
    void refreshContacts().catch((e) =>
      setError(e instanceof Error ? e.message : "LOAD_CONTACTS_FAILED"),
    );
  }, [tab, refreshContacts]);

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const list = messagesScrollRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [timeline, selectedConvId]);

  useEffect(() => {
    return () => {
      if (stickToBottomRaf.current) {
        window.cancelAnimationFrame(stickToBottomRaf.current);
        stickToBottomRaf.current = 0;
      }
      stickToBottomPendingRef.current = false;
    };
  }, []);

  const deskSocketStatus = useZaloDeskSocket(selectedAccountId, selectedConvId, {
    onFriendChange: () => setFriendRevision(value => value + 1),
    onAccountStatus: (payload) => {
      const previous = accounts.find(a => a.id === payload.account.id);
      if (previous && previous.updatedAt > payload.account.updatedAt) return;
      const prevOwnId = previous?.zaloOwnId;
      const identityChanged =
        Boolean(prevOwnId) &&
        Boolean(payload.account.zaloOwnId) &&
        prevOwnId !== payload.account.zaloOwnId;
      if (identityChanged) {
        invalidateCache(convCacheKey(payload.account.id));
        if (payload.account.id === selectedAccountId) {
          clearConversationUi();
          setContacts([]);
        }
      }
      setAccounts((prev) => {
        const i = prev.findIndex((a) => a.id === payload.account.id);
        if (i < 0) return [payload.account, ...prev];
        const next = [...prev];
        next[i] = payload.account;
        return next;
      });
      if (payload.account.status === "CONNECTED") {
        const fitsSlot =
          (!selectedAccountId && (!branchSlot ||
            matchDeskAccountForBranch([payload.account], branchSlot)?.id === payload.account.id)) ||
          payload.account.id === selectedAccountId;
        if (fitsSlot && (!prevOwnId || !accountOnline || identityChanged)) {
          setSelectedAccountId(payload.account.id);
          setQr(null);
          setNickPanelOpen(false);
        }
        return;
      }
      if (payload.account.id === selectedAccountId) {
        setQr(payload.qrImageBase64 ?? null);
        if (payload.account.lastError !== DESK_SESSION_EXPIRED) clearConversationUi();
      }
    },
    onConversationUpsert: (row) => {
      if (row.accountId !== selectedAccountId) return;
      changesDuringLoad.current?.add(row.id);
      setConversations((prev) => {
        const existing = prev.find((conversation) => conversation.id === row.id);
        if (!accountOnline && !existing) return prev;
        if (row.nickname !== existing?.nickname || row.unresolved !== existing?.unresolved || row.unread !== existing?.unread) invalidateCache(convCacheKey(row.accountId));
        return mergeConversations(prev, [row]);
      });
    },
    onConversationRemoved: (payload) => {
      if (payload.accountId !== selectedAccountId) return;
      changesDuringLoad.current?.add(payload.conversationId);
      setConversations((prev) =>
        prev.filter((c) => c.id !== payload.conversationId),
      );
      setSelectedConvId((cur) => {
        if (cur !== payload.conversationId) return cur;
        setMessages([]);
        setPanelPreference(null);
        return payload.mergedIntoId || null;
      });
      invalidateCache(convCacheKey(payload.accountId));
    },
    onPollChange: polls.scheduleRefresh,
    onTyping: (payload) => {
      if (payload.conversationId !== selectedConvId) return;
      if (payload.fromId && payload.fromId === selectedAccount?.zaloOwnId) return;
      setPeerTyping(payload);
      if (typingClearTimer.current) clearTimeout(typingClearTimer.current);
      typingClearTimer.current = setTimeout(() => setPeerTyping(null), 4000);
    },
    onMessageNew: (payload) => {
      if (payload.conversationId === groupId && pollNotice(payload.message.body)) polls.scheduleRefresh();
      if (selectedAccount?.status !== "CONNECTED") return;
      if (payload.conversationId === selectedConvId) {
        setMessages((prev) =>
          trimMessagesWindow(
            mergeMessageRows(
              dropOptimisticStickers(prev, payload.message, optimisticStickers.current),
              [payload.message],
            ),
            stickToBottomRef.current,
          ),
        );
      }
      if (payload.conversation.accountId === selectedAccountId) {
        setConversations((prev) =>
          mergeConversations(prev, [payload.conversation]),
        );
      }
      if (
        (payload.message.direction === "IN" && payload.conversationId !== selectedConvId) ||
        (payload.message.direction === "OUT" && payload.conversation.unread === 0)
      ) {
        refreshSidebarNotices();
      }
    },
  });

  const qrEtagRef = useRef<{ accountId: string; tag: string } | null>(null);
  const hasQr = Boolean(qr);
  useEffect(() => {
    if (!selectedAccountId || selectedAccount?.status !== "PENDING_QR") return;
    const controller = new AbortController();
    const delay = deskSocketStatus === "live" && hasQr ? 15_000 : 4_000;
    let timer: number | undefined;
    let loading = false;
    async function pollQr() {
      if (!hubActiveRef.current || document.visibilityState !== "visible" || controller.signal.aborted || loading) return;
      loading = true;
      try {
        const known = qrEtagRef.current;
        const res = await fetch(`/api/zalo-desk/accounts/${selectedAccountId}/qr`, {
          credentials: "include",
          cache: "no-store",
          headers: hasQr && known?.accountId === selectedAccountId ? { "If-None-Match": known.tag } : undefined,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (controller.signal.aborted) return;
        const tag = res.headers.get("ETag");
        if (tag && selectedAccountId) qrEtagRef.current = { accountId: selectedAccountId, tag };
        if (data.account) {
          setAccounts(prev => prev.map(account =>
            account.id === data.account.id && account.status === "PENDING_QR" ? data.account : account));
        }
        if (data.qrImageBase64) setQr(data.qrImageBase64);
      } catch {
        // The next poll or Socket.IO will supply the status.
      } finally {
        loading = false;
      }
    }
    if (!hasQr) timer = window.setTimeout(pollQr, 0);
    const interval = window.setInterval(pollQr, delay);
    document.addEventListener("visibilitychange", pollQr);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", pollQr);
    };
  }, [selectedAccountId, selectedAccount?.status, deskSocketStatus, hasQr]);

  async function createAccountForBranch(
    slot: ZaloDeskBranchSlot,
  ): Promise<ZaloDeskAccountDto | null> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/zalo-desk/accounts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: slot }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "CREATE_FAILED");
      return data.account as ZaloDeskAccountDto;
    } catch (e) {
      setError(e instanceof Error ? e.message : "CREATE_FAILED");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createAccount(opts?: { openPanel?: boolean }) {
    if (branchSlot) {
      const created = await createAccountForBranch(branchSlot);
      if (created) {
        setAccounts((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
        setSelectedAccountId(created.id);
        if (opts?.openPanel !== false && !showLoginGate) {
          setNickPanelOpen(true);
        }
        if (canEdit) void startQr(created.id, { openPanel: opts?.openPanel });
      }
      return created;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/zalo-desk/accounts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: personal ? PERSONAL_DESK_LABEL : "Nick mới" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "CREATE_FAILED");
      setAccounts((prev) => [data.account, ...prev]);
      setSelectedAccountId(data.account.id);
      if (opts?.openPanel !== false && !showLoginGate) {
        setNickPanelOpen(true);
      }
      if (personal && canEdit) void startQr(data.account.id, { openPanel: opts?.openPanel });
      return data.account as ZaloDeskAccountDto;
    } catch (e) {
      setError(e instanceof Error ? e.message : "CREATE_FAILED");
      return null;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || !canAddAccount) return;
    function onAdd() {
      void createAccount();
    }
    window.addEventListener(CHAT_ADD_ACCOUNT_EVENT, onAdd);
    return () => window.removeEventListener(CHAT_ADD_ACCOUNT_EVENT, onAdd);
    // createAccount closes over latest slot/personal flags.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, canAddAccount, branchSlot, personal]);

  async function startQr(
    accountId?: string | null,
    opts?: { openPanel?: boolean },
  ) {
    const id = accountId ?? selectedAccountId;
    if (!id) return;
    if (expired) loginBootRef.current = true;
    setBusy(true);
    setError(null);
    setQr(null);
    if (opts?.openPanel !== false && !showLoginGate && !expired) {
      setNickPanelOpen(true);
    }
    try {
      const res = await fetch(`/api/zalo-desk/accounts/${id}/qr/start`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json();
      if (data.account) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === data.account.id ? data.account : a)),
        );
      }
      if (!res.ok) {
        throw new Error(data.message || data.code || "QR_FAILED");
      }
      if (!data.qrImageBase64) {
        throw new Error(
          "Server không trả QR — thử lại hoặc kiểm tra mạng tới Zalo",
        );
      }
      setQr(data.qrImageBase64);
    } catch (e) {
      setError(e instanceof Error ? e.message : "QR_FAILED");
      setQr(null);
    } finally {
      setBusy(false);
    }
  }

  const bootstrapQrLogin = useCallback(async () => {
    setError(null);
    try {
      let list = accounts;
      // Branch desks must only ever log in their own nick; falling back to another
      // branch's (possibly CONNECTED) nick returns no QR and used to cause a request loop.
      const personalPool = personal ? listPersonalDeskAccounts(list) : list;
      let accountId = branchSlot
        ? (matchDeskAccountForBranch(list, branchSlot)?.id ?? null)
        : personal
          ? (personalPool.find((a) => a.id === selectedAccountId)?.id ?? personalPool[0]?.id ?? null)
          : (selectedAccountId ?? list[0]?.id ?? null);

      if (!accountId) {
        if (personal) throw new Error("Chưa có Zalo cá nhân — bấm + trên thanh tab");
        if (!isAdmin || !canCreate) throw new Error("Liên hệ Admin để tạo tài khoản Zalo dùng chung cho cơ sở.");
        setBusy(true);
        const res = await fetch("/api/zalo-desk/accounts", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            label: branchSlot ?? "Nick mới",
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.code || "CREATE_FAILED");
        const created = data.account as ZaloDeskAccountDto;
        list = [created, ...list.filter((a) => a.id !== created.id)];
        setAccounts(list);
        accountId = created.id;
        setSelectedAccountId(accountId);
        setBusy(false);
      } else if (selectedAccountId !== accountId) {
        setSelectedAccountId(accountId);
      }

      setBusy(true);
      setQr(null);
      const qrRes = await fetch(`/api/zalo-desk/accounts/${accountId}/qr/start?reuse=1`, {
        method: "POST",
        credentials: "include",
      });
      const qrData = await qrRes.json();
      if (qrData.account) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === qrData.account.id ? qrData.account : a)),
        );
      }
      if (!qrRes.ok) {
        throw new Error(qrData.message || qrData.code || "QR_FAILED");
      }
      if (!qrData.qrImageBase64) {
        throw new Error(
          "Server không trả QR — thử lại hoặc kiểm tra mạng tới Zalo",
        );
      }
      setQr(qrData.qrImageBase64);
    } catch (e) {
      // Keep loginBootRef=true: auto-bootstrap must not retry on failure (manual retry only).
      setError(e instanceof Error ? e.message : "QR_FAILED");
      setQr(null);
    } finally {
      setBusy(false);
    }
  }, [accounts, selectedAccountId, branchSlot, personal, isAdmin, canCreate]);

  useEffect(() => {
    if (hasConnectedAccount) {
      loginBootRef.current = false;
      setNickPanelOpen(false);
      return;
    }
    if (!canEdit || !accountsReady || expired || loginBootRef.current) return;
    if (personal && slotAccounts.length === 0) return;
    loginBootRef.current = true;
    void bootstrapQrLogin();
  }, [canEdit, accountsReady, hasConnectedAccount, expired, bootstrapQrLogin, personal, slotAccounts.length]);

  async function disconnect(clearSession: boolean) {
    if (!selectedAccountId) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/zalo-desk/accounts/${selectedAccountId}/disconnect`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clearSession }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "DISCONNECT_FAILED");
      invalidateCache(convCacheKey(selectedAccountId));
      setAccounts((prev) =>
        prev.map((a) => (a.id === data.account.id ? data.account : a)),
      );
      setQr(null);
      clearConversationUi();
      setContacts([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "DISCONNECT_FAILED");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!selectedAccountId || !isAdmin || busy) return;
    const target = accounts.find((a) => a.id === selectedAccountId);
    const label = target?.displayName || target?.label || "nick này";
    const ok = window.confirm(
      `Xoá "${label}"? Toàn bộ hội thoại và tin nhắn đã lưu của nick sẽ bị xoá, không hoàn tác.`,
    );
    if (!ok) return;
    const id = selectedAccountId;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/zalo-desk/accounts/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.code || "DELETE_FAILED");
      invalidateCache(convCacheKey(id));
      setAccounts((prev) => prev.filter((a) => a.id !== id));
      setSelectedAccountId(null);
      setQr(null);
      clearConversationUi();
      setContacts([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "DELETE_FAILED");
    } finally {
      setBusy(false);
    }
  }

  async function sendTextPayload(
    payload: string,
    styles: DeskStyleRange[] = [],
    mentionPayload: DeskComposerSendPayload["mentions"] = [],
    onPartial?: (remaining: string) => void,
  ): Promise<boolean> {
    if (!selectedConvId || !payload) return false;
    if (payload.length > DESK_TEXT_TOTAL_LIMIT) {
      setError("Tin nhắn quá dài để gửi một lần.");
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const quote =
        replyQuote?.msgId && replyQuote.cliMsgId
          ? {
              msgId: replyQuote.msgId,
              cliMsgId: replyQuote.cliMsgId,
              fromId: replyQuote.fromId,
              body: replyQuote.body,
              sentAt: replyQuote.sentAt,
            }
          : undefined;
      // Phone-sync rows may lack global msgId — still send plain text after local banner.
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/send`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: payload,
            mentions: mentionPayload,
            styles: styles.length ? styles : undefined,
            quote,
          }),
        },
      );
      const data = await res.json();
      if (data.code === "ZALO_SESSION_EXPIRED") {
        await refreshAccounts();
        return false;
      }
      const rows = Array.isArray(data.messages)
        ? data.messages
        : data.message
          ? [data.message]
          : [];
      applySentConversation(data.conversation);
      if (currentConversation.current === selectedConvId && rows.length > 0) {
        setMessages((prev) => mergeMessageRows(prev, rows));
      }
      if (!res.ok) {
        if (typeof data.remainingText === "string" && data.remainingText) {
          onPartial?.(data.remainingText);
        }
        const code = data.code || "SEND_FAILED";
        throw new Error(
          code === "TEXT_TOO_LONG"
            ? "Tin nhắn quá dài để gửi một lần."
            : code,
        );
      }
      if (currentConversation.current !== selectedConvId) return true;
      if (data.code === "SENT_AWAITING_SYNC") {
        setError("Zalo đã nhận tin nhắn. Desk chưa lưu được bản sao, vui lòng kiểm tra hội thoại trước khi gửi lại.");
        void refreshMessages(selectedConvId, { soft: true }).catch(() => undefined);
      }
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "SEND_FAILED");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendText(draft?: DeskComposerSendPayload) {
    const serialized = draft ?? composerRef.current?.serialize() ?? { text: "", styles: [] };
    const trimmed = trimDeskSendPayload(
      serialized.text,
      serialized.styles,
      draft?.mentions ?? composerRef.current?.mentionsPayload() ?? [],
    );
    if (!trimmed.text) return;
    // Keep the editor mounted and ready for the next message while the request is in flight.
    composerRef.current?.clear();
    let remaining = trimmed.text;
    const ok = await sendTextPayload(
      trimmed.text,
      trimmed.styles,
      trimmed.mentions,
      value => { remaining = value; },
    );
    if (currentConversation.current !== selectedConvId) return;
    if (ok) {
      setReplyQuote(current => current === replyQuote ? null : current);
    } else {
      const sent = trimmed.text.length - remaining.length;
      composerRef.current?.restoreDraft(remaining, trimmed.mentions
        .filter(m => m.pos >= sent).map(m => ({ ...m, pos: m.pos - sent })));
    }
  }

  function buildReplyQuote(m: ZaloDeskMessageDto): ReplyQuote {
    const preview = formatMessage(m).display || m.body || "[Tin nhắn]";
    return {
      messageId: m.id,
      // Empty msgId → local reply banner only (no Zalo quote wire) for phone-sync rows.
      msgId: m.zaloMsgId || "",
      cliMsgId: m.cliMsgId || m.zaloMsgId || "",
      fromId: m.fromId,
      fromName: m.operator?.name || readableName(m.fromName) || (m.direction === "OUT" ? "Bạn" : "Thành viên"),
      body: preview.slice(0, 4000),
      sentAt: m.sentAt,
    };
  }

  async function runMessageAction(
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    if (!selectedConvId) return null;
    setMsgActionBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${encodeURIComponent(selectedConvId)}/message-actions`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await res.json();
      if (data.code === "ZALO_SESSION_EXPIRED") {
        await refreshAccounts();
        return null;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string" && data.message
            ? data.message
            : data.code === "MISSING_ZALO_MSG_ID"
              ? "Tin này chưa có global msgId (thường là tin đồng bộ từ ĐT). Thử tin live mới hơn."
              : data.code || "ACTION_FAILED",
        );
      }
      return data as Record<string, unknown>;
    } catch (e) {
      setError(e instanceof Error ? e.message : "ACTION_FAILED");
      return null;
    } finally {
      setMsgActionBusy(false);
    }
  }

  async function reactToMessage(m: ZaloDeskMessageDto, icon: DeskReactionIcon) {
    const data = await runMessageAction({
      action: "react",
      messageId: m.id,
      icon,
    });
    if (data?.ok !== true || data.icon !== icon) return;
    const ownId = selectedAccount?.zaloOwnId;
    if (!ownId) return;
    setMessages((prev) =>
      prev.map((row) => {
        if (row.id !== m.id) return row;
        const others = (row.reactions ?? []).filter((reaction) => reaction.fromId !== ownId);
        return {
          ...row,
          reactions: [...others, { icon, fromId: ownId, fromName: "Bạn" }],
        };
      }),
    );
  }

  async function deleteMessage(m: ZaloDeskMessageDto) {
    const data = await runMessageAction({
      action: "delete",
      messageId: m.id,
      msgId: m.zaloMsgId,
      cliMsgId: m.cliMsgId,
      fromId: m.fromId,
      onlyMe: true,
    });
    if (!data) return;
    setMessages((prev) => prev.filter((row) => row.id !== m.id));
  }

  async function undoMessage(m: ZaloDeskMessageDto) {
    const data = await runMessageAction({
      action: "undo",
      messageId: m.id,
      msgId: m.zaloMsgId,
      cliMsgId: m.cliMsgId,
    });
    if (!data) return;
    setMessages((prev) =>
      prev.map((row) =>
        row.id === m.id
          ? {
              ...row,
              recalled: true,
              body: "Tin nhắn đã được thu hồi",
              mediaUrl: null,
              mediaType: null,
              thumbUrl: null,
              meta: null,
              reactions: [],
            }
          : row,
      ),
    );
  }

  async function pinMessage(m: ZaloDeskMessageDto) {
    if (selectedConv?.threadType !== "USER") {
      setError("Ghim tin nhắn hiện chỉ hỗ trợ hội thoại 1-1");
      return;
    }
    const preview = formatMessage(m).display || m.body || "[Tin nhắn]";
    const data = await runMessageAction({
      action: "pin",
      messageId: m.id,
      msgId: m.zaloMsgId,
      cliMsgId: m.cliMsgId,
      fromId: m.fromId,
      fromName: readableName(m.fromName) || "Thành viên",
      body: preview.slice(0, 4000),
    });
    if (data) setError(null);
  }

  async function submitForward() {
    if (!forwardMsg || forwardTargets.size === 0) return;
    const preview =
      formatMessage(forwardMsg).display ||
      forwardMsg.body ||
      "[Tin nhắn]";
    const data = await runMessageAction({
      action: "forward",
      messageId: forwardMsg.id,
      msgId: forwardMsg.zaloMsgId,
      cliMsgId: forwardMsg.cliMsgId,
      body: preview.slice(0, 4000),
      sentAt: forwardMsg.sentAt,
      targetConversationIds: [...forwardTargets],
    });
    if (!data) return;
    closeForwardDialog();
  }

  function copyMessage(m: ZaloDeskMessageDto) {
    const textBody = formatMessage(m).display || m.body || "";
    if (!textBody.trim()) {
      setError("Không có nội dung văn bản để copy");
      return;
    }
    void navigator.clipboard.writeText(textBody).catch(() => {
      setError("Không copy được tin nhắn");
    });
  }

  async function sendMedia(
    file: File,
    opts?: { caption?: string; mentions?: DeskComposerSendPayload["mentions"]; manageBusy?: boolean },
  ): Promise<boolean> {
    if (!selectedConvId) return false;
    const manageBusy = opts?.manageBusy !== false;
    if (manageBusy) {
      setBusy(true);
      setError(null);
    }
    const localUrl =
      file.type.startsWith("image/") || file.type.startsWith("video/")
        ? URL.createObjectURL(file)
        : null;
    try {
      const form = new FormData();
      form.set("file", file);
      if (opts?.caption) {
        form.set("caption", opts.caption);
        const mentionPayload = opts.mentions ?? [];
        if (mentionPayload.length) form.set("mentions", JSON.stringify(mentionPayload));
      }
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/send-media`,
        { method: "POST", credentials: "include", body: form },
      );
      const data = await res.json();
      if (data.code === "ZALO_SESSION_EXPIRED") {
        await refreshAccounts();
        return false;
      }
      if (!res.ok) {
        throw new Error(data.message || data.code || "SEND_MEDIA_FAILED");
      }
      const msg = data.message as ZaloDeskMessageDto;
      applySentConversation(data.conversation);
      if (currentConversation.current !== selectedConvId) {
        if (localUrl) URL.revokeObjectURL(localUrl);
        return true;
      }
      if (localUrl) {
        setLocalMediaPreview((prev) => ({ ...prev, [msg.id]: localUrl }));
      }
      setMessages((prev) =>
        mergeMessageRows([msg], prev),
      );
      return true;
    } catch (e) {
      if (localUrl) URL.revokeObjectURL(localUrl);
      setError(e instanceof Error ? e.message : "SEND_MEDIA_FAILED");
      return false;
    } finally {
      if (manageBusy) setBusy(false);
    }
  }

  function filesFromClipboard(data: DataTransfer | null): File[] {
    if (!data) return [];
    const out: File[] = [];
    const seen = new Set<string>();

    for (const item of data.items) {
      if (item.kind !== "file") continue;
      if (
        !item.type.startsWith("image/") &&
        !item.type.startsWith("video/")
      ) {
        continue;
      }
      const raw = item.getAsFile();
      if (!raw) continue;
      const key = `${raw.name}:${raw.size}:${raw.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (raw.name && raw.name !== "image.png" && raw.name !== "blob") {
        out.push(raw);
        continue;
      }
      const ext =
        item.type === "image/jpeg"
          ? "jpg"
          : item.type === "image/webp"
            ? "webp"
            : item.type === "image/gif"
              ? "gif"
              : item.type.startsWith("video/")
                ? "mp4"
                : "png";
      out.push(
        new File([raw], `paste-${Date.now()}-${out.length}.${ext}`, {
          type: raw.type || item.type,
          lastModified: Date.now(),
        }),
      );
    }

    if (out.length === 0) {
      for (const file of data.files) {
        if (
          file.type.startsWith("image/") ||
          file.type.startsWith("video/")
        ) {
          out.push(file);
        }
      }
    }
    return out;
  }

  function onComposerPaste(e: ClipboardEvent<HTMLElement>) {
    if (!selectedConvId || busy) return;
    const files = filesFromClipboard(e.clipboardData);
    if (files.length > 0) {
      e.preventDefault();
      addPendingFiles(files);
      return;
    }
    const plain = e.clipboardData.getData("text/plain");
    if (!plain) return;
    e.preventDefault();
    document.execCommand("insertText", false, plain);
  }

  function onThreadDragEnter(e: DragEvent) {
    if (!selectedConvId || busy) return;
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  }

  function onThreadDragLeave(e: DragEvent) {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  }

  function onThreadDragOver(e: DragEvent) {
    if (!selectedConvId || busy) return;
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  function onThreadDrop(e: DragEvent) {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (!selectedConvId || busy) return;
    addPendingFiles(e.dataTransfer.files);
  }

  async function sendComposer(draft?: DeskComposerSendPayload) {
    if (!selectedConvId || busy) return;
    const attaches = pendingAttaches;
    const serialized = draft ?? composerRef.current?.serialize() ?? { text: "", styles: [] };
    const { text: caption, mentions: captionMentions } = trimDeskSendPayload(
      serialized.text, [], draft?.mentions ?? composerRef.current?.mentionsPayload() ?? [],
    );
    if (attaches.length === 0 && !caption) return;

    if (attaches.length > 0) {
      if (caption) composerRef.current?.clear();
      setBusy(true);
      setError(null);
      try {
        for (let i = 0; i < attaches.length; i++) {
          const item = attaches[i]!;
          const ok = await sendMedia(item.file, {
            caption: i === 0 ? caption : undefined,
            mentions: i === 0 ? captionMentions : undefined,
            manageBusy: false,
          });
          if (currentConversation.current !== selectedConvId) return;
          if (!ok) {
            if (i === 0 && caption) composerRef.current?.restoreDraft(serialized.text, draft?.mentions ?? []);
            // Keep failed + remaining files in the composer.
            const remaining = attaches.slice(i);
            const keepIds = new Set(remaining.map((a) => a.id));
            setPendingAttaches((prev) => {
              for (const p of prev) {
                if (!keepIds.has(p.id) && p.url) URL.revokeObjectURL(p.url);
              }
              return remaining;
            });
            return;
          }
        }
        clearPendingAttaches();
      } finally {
        setBusy(false);
      }
      return;
    }

    await sendText(draft ?? {
      text: serialized.text,
      styles: serialized.styles,
      mentions: composerRef.current?.mentionsPayload() ?? [],
    });
  }

  function notifyTyping() {
    if (!selectedConvId || !canCreate) return;
    const now = Date.now();
    if (now - typingSentAt.current < 3000) return;
    typingSentAt.current = now;
    void fetch(`/api/zalo-desk/conversations/${selectedConvId}/typing`, {
      method: "POST",
      credentials: "include",
    }).catch(() => undefined);
  }

  async function sendSticker(
    sticker: Pick<DeskSticker, "id" | "cateId" | "type"> & { thumbUrl?: string },
  ) {
    if (!selectedConvId) return;
    const conversationId = selectedConvId;
    const tempId = `local-sticker-${sticker.id}-${Date.now()}`;
    const mediaUrl = sticker.thumbUrl || stickerCdnUrl(sticker.id);
    optimisticStickers.current.set(tempId, sticker.id);
    setError(null);
    setMessages((prev) =>
      mergeMessageRows(prev, [
        {
          id: tempId,
          conversationId,
          direction: "OUT",
          fromId: selectedAccount?.zaloOwnId || "self",
          fromName: selectedAccount?.displayName || selectedAccount?.label || "Bạn",
          body: "[Sticker]",
          mediaUrl,
          mediaType: "sticker",
          thumbUrl: mediaUrl,
          sentAt: new Date().toISOString(),
          zaloMsgId: null,
          cliMsgId: null,
        },
      ]),
    );
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${conversationId}/send-sticker`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: sticker.id,
            cateId: sticker.cateId,
            type: sticker.type,
          }),
        },
      );
      const data = await res.json();
      if (data.code === "ZALO_SESSION_EXPIRED") {
        await refreshAccounts();
        setMessages((prev) => prev.filter((row) => row.id !== tempId));
        optimisticStickers.current.delete(tempId);
        return false;
      }
      if (!res.ok) {
        throw new Error(data.message || data.code || "SEND_STICKER_FAILED");
      }
      optimisticStickers.current.delete(tempId);
      applySentConversation(data.conversation);
      if (currentConversation.current !== conversationId) return;
      setMessages((prev) =>
        mergeMessageRows(
          prev.filter((row) => row.id !== tempId),
          [data.message],
        ),
      );
    } catch (e) {
      optimisticStickers.current.delete(tempId);
      setMessages((prev) => prev.filter((row) => row.id !== tempId));
      setError(e instanceof Error ? e.message : "SEND_STICKER_FAILED");
    }
  }

  async function patchContact(id: string, patch: Partial<ContactDto>) {
    const res = await fetch(`/api/zalo-desk/contacts/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.code || "PATCH_CONTACT_FAILED");
      return;
    }
    setContacts((prev) =>
      prev.map((c) => (c.id === data.contact.id ? data.contact : c)),
    );
  }

  function selectAccount(a: ZaloDeskAccountDto) {
    setSelectedAccountId(a.id);
    setSelectedConvId(null);
    setQr(null);
    if (a.status === "PENDING_QR") {
      if (!showLoginGate) setNickPanelOpen(true);
    }
  }

  function applyOperatorProfile(operator: DeskOperatorDto) {
    setMessages(rows => rows.map(row => row.operator?.id === operator.id ? { ...row, operator } : row));
  }

  if (!accountsReady) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-[#eef2f6]">
        <Loader2
          className="h-7 w-7 animate-spin text-[#0068ff]"
          aria-label="Đang tải"
        />
      </div>
    );
  }

  if (showLoginGate && !canEdit) {
    return <p className="p-5 text-sm text-zinc-600">Tài khoản Zalo chưa kết nối. Liên hệ quản trị viên để đăng nhập.</p>;
  }

  if (showLoginGate) {
    return (
      <ZaloDeskQrLogin
        qr={qr}
        busy={busy}
        error={error}
        accounts={slotAccounts}
        selectedAccountId={selectedAccountId}
        onRetry={() => {
          loginBootRef.current = true;
          void bootstrapQrLogin();
        }}
        onSelectAccount={(a) => {
          setSelectedAccountId(a.id);
          setSelectedConvId(null);
          loginBootRef.current = true;
          void startQr(a.id, { openPanel: false });
        }}
        onDismissError={() => setError(null)}
        canAddAccount={canAddAccount}
        onAddAccount={() => void createAccount({ openPanel: false })}
      />
    );
  }

  return (
    <FriendContext.Provider value={active && selectedAccountId && accountOnline && !expired ? view => setFriendDialog({ accountId: selectedAccountId, conversationId: selectedConvId, view }) : null}>
    <div
      ref={deskRef}
      className="@container relative flex h-full max-h-full min-h-0 w-full max-w-full overflow-hidden bg-white"
      style={
        {
          "--zd-blue": "#0068ff",
          "--zd-blue-soft": "#e8f3ff",
          "--zd-blue-bubble": "#dbebff",
          "--zd-rail": "#005ae0",
          "--zd-chat-bg": "#ebecef",
        } as CSSProperties
      }
    >
      {active && accountOnline && !expired && selectedAccountId && friendDialog?.accountId === selectedAccountId && friendDialog.conversationId === selectedConvId && (
        <FriendDialog key={selectedAccountId + selectedConvId} accountId={selectedAccountId}
          accountName={selectedAccount?.displayName || selectedAccount?.label || "Zalo Desk"} ownId={selectedOwnId}
          revision={friendRevision} personal={personal} view={friendDialog.view} destination={selectedConv} create={canCreate} update={canEdit}
          onClose={() => setFriendDialog(null)} onChange={() => setFriendRevision(value => value + 1)}
          onOpen={row => { setTab("chat"); patchConversation(row); selectConversation(row); setFriendDialog(null); }}
          onSent={(message, row) => {
            applySentConversation(row);
            if (message.conversationId === currentConversation.current) {
              setMessages(prev => mergeMessageRows(prev, [message]));
            }
          }}
        />
      )}
      {canEdit && operatorProfileOpen ? (
        <DeskOperatorProfileDialog onClose={() => setOperatorProfileOpen(false)} onSave={applyOperatorProfile} />
      ) : null}
      {/* Zalo PC-like icon rail */}
      <aside className={`relative z-10 h-full min-h-0 w-[56px] shrink-0 flex-col items-center overflow-y-auto bg-[var(--zd-rail)] py-3 text-white ${tab === "chat" && selectedConv ? "hidden @min-[680px]:flex" : "flex"}`}>
        <div className="mb-5 grid h-10 w-10 place-items-center rounded-full bg-[var(--zd-blue)] text-sm font-bold tracking-tight shadow-sm">
          Z
        </div>
        <nav className="flex flex-1 flex-col items-center gap-1">
          <button
            type="button"
            title="Tin nhắn"
            onClick={() => { setTab("chat"); setListCollapsed(false); }}
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition ${
              tab === "chat"
                ? "bg-white/15 text-white"
                : "text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            {tab === "chat" ? (
              <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r bg-[var(--zd-blue)]" />
            ) : null}
            <MessageSquare className="h-5 w-5" />
          </button>
          <button type="button" title="Danh sách bạn bè" aria-label="Danh sách bạn bè" aria-pressed={tab === "friends"}
            onClick={() => setTab("friends")}
            className={`grid h-11 w-11 place-items-center rounded-xl ${tab === "friends" ? "bg-white/15 text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}>
            <BookUser className="h-5 w-5" />
          </button>
          <button
            type="button"
            title="Danh bạ / CRM"
            onClick={() => setTab("crm")}
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition ${
              tab === "crm"
                ? "bg-white/15 text-white"
                : "text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            {tab === "crm" ? (
              <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r bg-[var(--zd-blue)]" />
            ) : null}
            <Contact className="h-5 w-5" />
          </button>
          <button
            type="button"
            title="Nick Zalo"
            onClick={() => setNickPanelOpen(true)}
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition ${
              nickPanelOpen
                ? "bg-white/15 text-white"
                : "text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            {nickPanelOpen ? (
              <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r bg-[var(--zd-blue)]" />
            ) : null}
            <Settings2 className="h-5 w-5" />
          </button>
          {canEdit ? (
            <button
              type="button"
              title="Hiển thị khi trả lời"
              aria-label="Hiển thị khi trả lời"
              aria-haspopup="dialog"
              onClick={() => setOperatorProfileOpen(true)}
              className="grid h-11 w-11 place-items-center rounded-xl text-white/75 transition hover:bg-white/10 hover:text-white"
            >
              <Palette className="h-5 w-5" />
            </button>
          ) : null}
        </nav>

        <div className="mt-auto flex flex-col items-center gap-2">
          {(branchSlot || personal ? slotAccounts : accounts).map((a) => (
              <div key={a.id} className="relative">
                <button
                  type="button"
                  title={a.displayName || a.label}
                  onClick={() => selectAccount(a)}
                  className={`relative rounded-full ring-2 transition ${
                    selectedAccountId === a.id
                      ? "ring-white"
                      : "ring-transparent opacity-80 hover:opacity-100"
                  }`}
                >
                  <ZaloAvatar
                    name={a.displayName || a.label}
                    avatarUrl={a.avatarUrl}
                    sizeClass="h-9 w-9"
                    textClass="text-[10px]"
                  />
                  <span
                    className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--zd-rail)] ${statusDotClass(a.status)}`}
                  />
                </button>
              </div>
          ))}
        </div>
      </aside>

      {tab === "chat" ? (
        <>
          {/* Conversation list */}
          <section id="desk-conversations" className={`relative z-0 h-full min-h-0 shrink-0 flex-col overflow-hidden border-r border-[#e5e7eb] bg-white ${
            selectedConv
              ? listCollapsed ? "hidden" : "hidden w-[clamp(248px,29%,320px)] @min-[680px]:flex"
              : "flex w-[calc(100%-56px)] @min-[680px]:w-[clamp(248px,29%,320px)]"
          }`}>
            <div className="max-h-[65%] shrink-0 overflow-y-auto">
            <div className="shrink-0 border-b border-[#e8eaed] bg-white px-3 pb-3 pt-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h1 className="text-[17px] font-semibold text-[#081c36]">
                  {branchSlot ? `Zalo ${branchSlot}` : personal ? "Zalo cá nhân" : "Chat"}
                </h1>
                <FriendButton view={{ kind: "find" }} label="Thêm bạn và lời mời kết bạn" />
                {canCreate && selectedAccountId && (
                  <MultiSend key={selectedAccountId} channel="desk" accountId={selectedAccountId}
                    name={selectedAccount?.displayName || selectedAccount?.label || "Zalo Desk"}
                    disabled={!accountOnline || expired} />
                )}
                {accountOnline && selectedAccountId ? (
                  <button type="button" disabled={!canEdit || syncingPhone} onClick={() => void requestPhoneSync()}
                    title="Đồng bộ tin nhắn từ điện thoại"
                    className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-60">
                    <RefreshCw className={syncingPhone ? "h-3.5 w-3.5 motion-safe:animate-spin" : "h-3.5 w-3.5"} />
                    {syncingPhone ? "Đang đồng bộ" : "Đồng bộ"}
                  </button>
                ) : null}
                <button
                  type="button"
                  title="QR đăng nhập nick" disabled={!canEdit}
                  onClick={() => void startQr()}
                  className="grid h-8 w-8 place-items-center rounded-lg text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)]"
                >
                  <QrCode className="h-4 w-4" />
                </button>
              </div>
              <label className="flex items-center gap-2 rounded-full bg-[#ebecf0] px-3 py-2 text-sm text-zinc-500">
                <Search className="h-4 w-4 shrink-0" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm kiếm"
                  className="w-full bg-transparent text-[13px] text-[#081c36] outline-none placeholder:text-zinc-400"
                />
              </label>
              {selectedAccount ? (
                <p className="mt-2 truncate px-1 text-[11px] text-zinc-400">
                  Nick:{" "}
                  <span className="font-medium text-zinc-600">
                    {selectedAccount.displayName || selectedAccount.label}
                  </span>
                  {selectedAccount.status === "CONNECTED" ? (
                    <span className="text-emerald-600"> · online</span>
                  ) : (
                    <span className="text-amber-600">
                      {" "}
                      · {selectedAccount.status.toLowerCase()}
                    </span>
                  )}
                  {selectedAccount.historyCatchUpRunning ? (
                    <span className="text-sky-600"> · đang nhận tin…</span>
                  ) : null}
                </p>
              ) : null}
            </div>

            {expired ? (
              <div className="mx-3 mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {DESK_SESSION_EXPIRED}
                <button type="button" disabled={!canEdit || busy} onClick={() => void startQr()}
                  className="mt-1 block font-semibold underline">Đăng nhập lại</button>
              </div>
            ) : selectedAccount &&
            selectedAccount.status !== "CONNECTED" &&
            selectedAccount.status !== "PENDING_QR" ? (
              <div className="mx-3 mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[12px] text-amber-900">
                Nick offline — tin mới trên điện thoại chưa vào Desk cho đến khi
                QR/kết nối lại. Desk chỉ mirror khi nick CONNECTED.
              </div>
            ) : null}
            {selectedAccount?.status === "CONNECTED" &&
            selectedAccount.historyCatchUpRunning ? (
              <div className="mx-3 mt-2 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-2 text-[12px] text-sky-900">
                Đang nhận tin nhắn trong thời gian mất kết nối…
              </div>
            ) : null}
            {selectedAccount?.status === "CONNECTED" &&
            !selectedAccount.historyCatchUpRunning &&
            !selectedAccount.lastPhoneSyncAt &&
            (!selectedAccount.historySyncedAt || selectedAccount.lastCatchUpInserted === 0) &&
            !phoneSyncPhase &&
            !phoneSyncEmpty ? (
              <div className="mx-3 mt-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-[12px] text-zinc-600">
                Nếu thiếu tin nhắn cũ, bấm Đồng bộ rồi xác nhận trên điện thoại.
              </div>
            ) : null}
            {selectedAccount?.status === "CONNECTED" &&
            dismissedSync !== syncKey &&
            (phoneSyncPhase || phoneSyncEmpty) ? (
              <div
                className={`relative mx-3 mt-2 rounded-lg border py-2 pl-2.5 pr-8 text-[12px] ${
                  phoneSyncEmpty ||
                  phoneSyncPhase === "error" ||
                  phoneSyncPhase === "declined"
                    ? "border-amber-200 bg-amber-50 text-amber-950"
                    : phoneSyncPhase === "done"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-sky-200 bg-sky-50 text-sky-950"
                }`}
              >
                {phoneSyncPhase === "done" || phoneSyncEmpty ? (
                  <button type="button" aria-label="Ẩn thông báo đồng bộ" title="Ẩn thông báo đồng bộ"
                    onClick={() => setDismissedSync(syncKey)}
                    className="absolute right-0.5 top-0.5 grid size-7 place-items-center rounded-md hover:bg-black/5">
                    <X size={15} aria-hidden />
                  </button>
                ) : null}
                <p>
                  {selectedAccount.phoneSyncDetail ||
                    (phoneSyncEmpty
                      ? "Lần đồng bộ từ điện thoại gần nhất nhập được 0 tin nhắn."
                      : "Đang đồng bộ tin nhắn cũ từ điện thoại…")}
                </p>
                {phoneSyncEmpty ||
                phoneSyncPhase === "error" ||
                phoneSyncPhase === "declined" ? (
                  <button
                    type="button"
                    className="mt-1 font-medium underline"
                    disabled={!canEdit || syncingPhone}
                    onClick={() => void requestPhoneSync()}
                  >
                    Đồng bộ lại
                  </button>
                ) : null}
              </div>
            ) : null}

            {error ? (
              <div className="mx-3 mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-[12px] text-rose-700">
                {error}
                <button
                  type="button"
                  className="ml-2 underline"
                  onClick={() => setError(null)}
                >
                  Ẩn
                </button>
              </div>
            ) : null}

            </div>
            <div className="flex shrink-0 justify-between gap-2 overflow-x-auto whitespace-nowrap border-b border-[#e5e7eb] px-2 text-xs font-medium @min-[950px]:px-3 @min-[950px]:text-[13px]">
              {([["all", "Tất cả"], ["unread", "Chưa đọc"], ["unresolved", "Chưa giải quyết"]] as const).map(([value, label]) => (
                <button key={value} type="button" onClick={() => setConversationFilter(value)}
                  aria-pressed={conversationFilter === value}
                  className="border-b-2 border-transparent py-2 text-zinc-600 aria-pressed:border-[#005ae0] aria-pressed:text-[#005ae0]">
                  {label}
                </button>
              ))}
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {filteredConversations.map((c) => {
                const active = selectedConvId === c.id;
                const pinned = Boolean(c.pinned);
                // Conversation summaries lack message IDs. Never infer a phone import after the last sync.
                const mayBeImported = c.threadType === "USER" && selectedAccount?.lastPhoneSyncAt &&
                  c.updatedAt <= selectedAccount.lastPhoneSyncAt;
                const preview = deskConversationSnippet(c.preview, c.previewAuthor, Boolean(mayBeImported));
                return (
                  <li key={c.id} className="relative">
                    <button
                      type="button"
                      onClick={() => selectConversation(c)}
                      className={`flex w-full items-center gap-3 py-2.5 pl-3 text-left transition ${canEdit ? "pr-9" : "pr-3"} ${
                        c.unresolved
                          ? active
                            ? "bg-green-100 shadow-[inset_3px_0_0_#15803d]"
                            : "bg-green-50 hover:bg-green-100"
                          : active
                            ? "bg-[#dbebff]"
                            : pinned
                              ? "bg-white hover:bg-[#eef3f9]"
                              : "bg-transparent hover:bg-white/80"
                      }`}
                    >
                      <DeskThreadAvatar
                        name={c.title}
                        avatarUrl={c.avatarUrl}
                        memberAvatars={
                          c.memberAvatarSample?.length
                            ? c.memberAvatarSample
                            : memberAvatarsByConv[c.id] ||
                              (selectedConvId === c.id
                                ? memberAvatarSample
                                : undefined)
                        }
                        sizeClass="h-12 w-12"
                        textClass="text-sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[14px] font-semibold text-[#081c36]">
                            {c.unresolved && <span className="sr-only">Chưa giải quyết. </span>}
                            {c.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-zinc-400">
                            {formatConvTime(c.updatedAt, c.preview)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] text-zinc-500">
                            {preview || (c.threadType === "GROUP" ? "Nhóm" : "Tin nhắn")}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5">
                            {c.unread > 0 ? (
                              <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--zd-blue)] px-1.5 text-[10px] font-bold text-white">
                                {c.unread > 99 ? "99+" : c.unread}
                              </span>
                            ) : null}
                            {pinned ? (
                              <Pin
                                className="h-3.5 w-3.5 fill-zinc-400 text-zinc-400"
                                aria-label="Đã ghim"
                              />
                            ) : null}
                          </span>
                        </div>
                      </div>
                    </button>
                    {canEdit && <ConversationStatusMenu
                      title={c.title}
                      unresolved={c.unresolved}
                      onChange={() => toggleUnresolved(c)}
                    />}
                  </li>
                );
              })}
              {!selectedAccountId ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  Chọn nick ở thanh trái để bắt đầu
                </li>
              ) : !accountOnline && !expired ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  Nick đã ngắt kết nối — QR đăng nhập để xem lại hội thoại
                </li>
              ) : filteredConversations.length === 0 ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  {search.trim()
                    ? "Không tìm thấy hội thoại"
                    : conversationFilter === "unresolved"
                      ? loadingUnresolved ? "Đang tải…" : "Không có hội thoại chưa giải quyết"
                      : conversationFilter === "unread"
                        ? "Không có hội thoại chưa đọc"
                        : "Chưa có hội thoại — kết nối QR rồi chat trên Zalo"}
                </li>
              ) : null}
            </ul>
          </section>

          {/* Thread */}
          <section
            className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white"
            onDragEnter={onThreadDragEnter}
            onDragLeave={onThreadDragLeave}
            onDragOver={onThreadDragOver}
            onDrop={onThreadDrop}
          >
            {selectedConv ? (
              <>
                {dragOver ? (
                  <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-[var(--zd-blue)]/12 backdrop-blur-[1px]">
                    <div className="rounded-2xl border-2 border-dashed border-[var(--zd-blue)] bg-white/95 px-8 py-6 text-center shadow-lg">
                      <Paperclip className="mx-auto mb-2 h-7 w-7 text-[var(--zd-blue)]" />
                      <p className="text-[15px] font-semibold text-[#081c36]">
                        Thả file để đính kèm
                      </p>
                      <p className="mt-1 text-[12px] text-zinc-500">
                        Tối đa {MAX_PENDING_ATTACH} ảnh / video / file mỗi lần
                      </p>
                    </div>
                  </div>
                ) : null}
                <header className="flex h-[62px] shrink-0 items-center gap-2 border-b border-[#e5e7eb] px-2 @min-[680px]:px-3">
                  <button type="button" aria-controls="desk-conversations" aria-expanded={!listCollapsed}
                    aria-label={listCollapsed ? "Mở rộng danh sách hội thoại" : "Thu gọn danh sách hội thoại"}
                    title={listCollapsed ? "Mở rộng danh sách hội thoại" : "Thu gọn danh sách hội thoại"}
                    onClick={() => setListCollapsed(v => !v)}
                    className="hidden size-8 shrink-0 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100 @min-[680px]:grid">
                    {listCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
                  </button>
                  <button type="button" className="@min-[680px]:hidden" aria-label="Danh sách hội thoại" onClick={() => setSelectedConvId(null)}>
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <DeskThreadAvatar
                    name={selectedConv.title}
                    avatarUrl={selectedConv.avatarUrl}
                    memberAvatars={memberAvatarSample.length ? memberAvatarSample : selectedConv.memberAvatarSample}
                    sizeClass="h-10 w-10"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-[#081c36]">
                      {selectedConv.title}
                    </div>
                    <div className="truncate text-[12px] text-zinc-500">
                      {selectedConv.threadType === "GROUP"
                        ? memberCountByConv[selectedConv.id] != null
                          ? `${memberCountByConv[selectedConv.id]} thành viên`
                          : "Nhóm"
                        : "Trò chuyện"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-zinc-500">
                    {accountOnline && selectedAccountId ? (
                      <button type="button" title="Đồng bộ lại từ điện thoại"
                        aria-label="Đồng bộ lại từ điện thoại"
                        className="grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f0f2f5] disabled:opacity-50"
                        disabled={!canEdit || busy || syncingPhone}
                        onClick={() => void requestPhoneSync()}>
                        <RefreshCw className="h-4 w-4" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setPanelPreference(!infoOpen)}
                      className={`grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f0f2f5] ${
                        infoOpen
                          ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                          : ""
                      }`}
                      title="Thông tin"
                    >
                      <PanelRight className="h-5 w-5" />
                    </button>
                  </div>
                </header>

                {active && accountOnline && !expired && selectedConv.threadType === "USER" && <FriendBanner
                  key={selectedConv.id} accountId={selectedConv.accountId} revision={friendRevision}
                  peer={{ id: selectedConv.threadId, name: selectedConv.title, avatar: selectedConv.avatarUrl }} />}
                <div
                  ref={messagesScrollRef}
                  onLoadCapture={() => {
                    scheduleStickMessagesToBottom();
                  }}
                  className="min-h-0 flex-1 space-y-1 overflow-x-hidden overflow-y-auto bg-[var(--zd-chat-bg)] px-3 py-3 sm:px-4"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    const distanceFromBottom =
                      el.scrollHeight - el.scrollTop - el.clientHeight;
                    if (!stickToBottomPendingRef.current) {
                      stickToBottomRef.current = distanceFromBottom < 96;
                    }
                    if (
                      el.scrollTop < 72 &&
                      hasMoreOlder &&
                      !loadingOlderRef.current
                    ) {
                      void loadOlderMessages();
                    }
                  }}
                >
                  {loadingOlder ? (
                    <div className="flex items-center justify-center gap-2 py-2 text-[12px] text-zinc-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Đang tải tin cũ…
                    </div>
                  ) : hasMoreOlder ? (
                    <div className="py-1 text-center text-[11px] text-zinc-400">
                      Kéo lên để xem tin cũ hơn
                    </div>
                  ) : messages.length > 0 ? (
                    <div className="py-1 text-center text-[11px] text-zinc-400">
                      Đã hết tin Desk lưu cho hội thoại này
                    </div>
                  ) : null}
                  {messagesLoading && messages.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-zinc-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Đang tải tin nhắn…
                    </div>
                  ) : null}
                  {timeline.map((row, index) => {
                    const sentAt = timelineSentAt(row);
                    const dayKey = sentAt ? zaloCalendarDayKey(sentAt) : "";
                    const prevRow = index > 0 ? timeline[index - 1] : undefined;
                    const prevAt = prevRow ? timelineSentAt(prevRow) : "";
                    const dayLabel =
                      dayKey && dayKey !== (prevAt ? zaloCalendarDayKey(prevAt) : "")
                        ? formatZaloDayLabel(sentAt)
                        : "";
                    if ("poll" in row) {
                      const { poll, notices } = row;
                      return (
                        <Fragment key={`poll:${poll.id}:${notices[0]?.id ?? "board"}`}>
                        {dayLabel ? <ZaloDaySeparator label={dayLabel} /> : null}
                        <div className="mx-auto w-full max-w-[360px] py-2">
                          <DeskPollCard poll={poll} controls={polls} disabled={!canEdit || !accountOnline} />
                          {notices.length > 0 && !poll.anonymous && (
                            <details className="mt-1 text-center text-xs text-zinc-500">
                              <summary className="cursor-pointer">{notices.length} thông báo · {formatMsgTime(notices.at(-1)!.sentAt)}</summary>
                              {notices.map(n => <p key={n.id} className="break-words py-1">{n.body}</p>)}
                            </details>
                          )}
                        </div>
                        </Fragment>
                      );
                    }
                    const m = row.message;
                    const friendNotice = friendNotices.get(m.id);
                    if (friendNotice) {
                      return (
                        <Fragment key={m.id}>
                          {dayLabel && <ZaloDaySeparator label={dayLabel} />}
                          <div className="flex justify-center px-3 py-2">
                            <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-wewin-border bg-white px-3 py-1.5 text-center text-xs font-medium text-wewin-navy">
                              <ZaloAvatar name={selectedConv.title} avatarUrl={selectedConv.avatarUrl || senderAvatars[selectedConv.threadId]} sizeClass="h-5 w-5" textClass="text-[9px]" />
                              <span className="min-w-0 break-words">{friendNotice}</span>
                            </p>
                          </div>
                        </Fragment>
                      );
                    }
                    const nearby = (other?: ZaloDeskMessageDto) =>
                      other && !friendNotices.has(other.id) && other.direction === m.direction && other.fromId === m.fromId &&
                      other.operator?.id === m.operator?.id &&
                      Math.abs(Date.parse(m.sentAt) - Date.parse(other.sentAt)) < 300_000;
                    const prev = timeline[index - 1];
                    const next = timeline[index + 1];
                    const first = !prev || !("message" in prev) || !nearby(prev.message);
                    const last = !next || !("message" in next) || !nearby(next.message);
                    const member = memberById.get(m.fromId);
                    const sender = readableName(member?.displayName) || readableName(m.fromName) || "Thành viên";
                    const out = m.direction === "OUT";
                    const operator = out ? m.operator : undefined;
                    const color = operator ? DESK_OPERATOR_COLORS[operator.color] : null;
                    const file = m.mediaType === "file" ? splitDeskFileBody(m.body) : null;
                    const formattedBody = file ? formatDeskMessageBody(file.caption) : formatMessage(m);
                    const recalled = Boolean(m.recalled);
                    const isCardMsg = !recalled && isDeskCardType(m.mediaType);
                    const isCallMsg = !recalled && (m.mediaType === "call" || (!m.mediaType && Boolean(formattedBody.call)));
                    const visual = isVisualMedia(m.mediaType);
                    const localPreview = localMediaPreview[m.id] ?? null;
                    const hasMediaUrl = Boolean(m.mediaUrl || localPreview);
                    const isMediaMsg = !recalled && m.mediaType !== "link" &&
                      (Boolean(m.mediaType) || hasMediaUrl || isCallMsg);
                    const showText = !recalled && !isCardMsg && Boolean(formattedBody.display) && !isCallMsg &&
                      !(isMediaMsg &&
                        /^\[(Sticker|Image|GIF|Video|media|File|Voice|Tin hệ thống)\]$/i.test(formattedBody.display));
                    const bareMedia = (visual && !showText && hasMediaUrl) || isCardMsg;
                    const receipt = outboundReceipt(m, messages, selectedConv);
                    const bubbleChrome =
                      recalled
                        ? "rounded-md border border-[#dce1e6] bg-white px-2.5 py-1.5 text-[#62738a]"
                        : bareMedia
                        ? "bg-transparent p-0 shadow-none"
                        : out
                          ? `rounded-md border px-2.5 py-1.5 text-[#081c36] ${color?.bubble ?? "border-[#c8def5] bg-[var(--zd-blue-bubble)]"}`
                          : "rounded-md border border-[#dce1e6] bg-white px-2.5 py-1.5 text-[#081c36]";
                    return (
                      <Fragment key={m.id}>
                      {dayLabel ? <ZaloDaySeparator label={dayLabel} /> : null}
                      <div
                        className={`flex gap-2.5 ${first ? "pt-1" : ""} ${out ? "justify-end" : "justify-start"}`}
                      >
                        {!out ? (
                          <div className={`w-9 shrink-0 self-start ${first ? "" : "invisible"}`}>
                            <ZaloAvatar
                              name={groupId ? sender : selectedConv.title}
                              avatarUrl={
                                selectedConv.threadType === "USER"
                                  ? selectedConv.avatarUrl ||
                                    senderAvatars[m.fromId] ||
                                    senderAvatars[selectedConv.threadId]
                                  : member?.avatarUrl || senderAvatars[m.fromId]
                              }
                              sizeClass="h-9 w-9"
                              textClass="text-[9px]"
                            />
                          </div>
                        ) : null}
                        <div
                          className={`flex min-w-0 w-full max-w-[min(100%,540px)] flex-col overflow-visible ${
                            out ? "items-end" : "items-start"
                          }`}
                        >
                          <DeskMessageHover
                            outbound={out}
                            canAct={accountOnline && !expired && !recalled}
                            canCreate={canCreate}
                            canEdit={canEdit}
                            canDelete={canDelete}
                            canPin={selectedConv.threadType === "USER"}
                            canUndo={out && !recalled}
                            reactions={m.reactions ?? []}
                            scrollRef={messagesScrollRef}
                            busy={msgActionBusy || busy}
                            onReply={() => {
                              setReplyQuote(buildReplyQuote(m));
                              composerRef.current?.focus();
                            }}
                            onForward={() => {
                              setForwardMsg(m);
                              setForwardTargets(new Set());
                              setForwardSearch("");
                              setForwardConversations(
                                sortForwardConversations(conversations),
                              );
                            }}
                            onCopy={() => copyMessage(m)}
                            onPin={() => void pinMessage(m)}
                            onDelete={() => void deleteMessage(m)}
                            onUndo={() => void undoMessage(m)}
                            onReact={(icon) => void reactToMessage(m, icon)}
                            checkReaction={[m.zaloMsgId, m.cliMsgId].every(id =>
                              id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) ? undefined : async () => {
                              const result = await runMessageAction({ action: "checkReaction", messageId: m.id });
                              return result ? result.available === true : null;
                            }}
                          >
                            <div className={`relative min-w-0 max-w-full text-[14px] leading-[1.45] ${bubbleChrome}`}>
                              {operator && color ? (
                                <div className={`mb-1 w-fit max-w-full break-words rounded px-1.5 py-0.5 text-[11px] font-semibold ${color.label}`}>
                                  {operator.name}
                                </div>
                              ) : null}
                              {!out && groupId && first ? (
                                <div className="mb-1 truncate text-[12px] text-[#52647c]">{sender}</div>
                              ) : null}
                              {recalled ? (
                                <p className="italic">Tin nhắn đã được thu hồi</p>
                              ) : (
                                <>
                                  {m.meta?.quote ? <DeskQuoteBanner quote={m.meta.quote} /> : null}
                                  {isCallMsg ? (
                                    <CallMessageCard
                                      body={formattedBody.display || m.body}
                                      outbound={out}
                                    />
                                  ) : isCardMsg && m.mediaType ? (
                                    <DeskSpecialCard
                                      mediaType={m.mediaType}
                                      contactQrLookup={m.mediaType === "contact" && accountOnline && !expired
                                        ? `/api/zalo-desk/conversations/${m.conversationId}/contact-qr?messageId=${encodeURIComponent(m.id)}`
                                        : undefined}
                                      mediaUrl={m.mediaUrl}
                                      thumbUrl={m.thumbUrl}
                                      body={m.body}
                                      meta={m.meta}
                                      inbound={!out}
                                      canSend={canCreate && accountOnline && !expired}
                                      busy={busy}
                                      onSendSticker={(sticker) => void sendSticker(sticker)}
                                      onPreview={(url, title) =>
                                        setLightbox({ items: [{ url, title, kind: "image" }], index: 0 })
                                      }
                                    />
                                  ) : isMediaMsg ? (
                                    <MessageMedia
                                      mediaType={m.mediaType}
                                      mediaUrl={m.mediaUrl}
                                      body={file?.name ?? m.body}
                                      localPreview={localPreview}
                                      bare={bareMedia}
                                      onPreview={(item) =>
                                        setLightbox({ items: [item], index: 0 })
                                      }
                                    />
                                  ) : null}
                                  {showText ? (
                                    <div
                                      className={`whitespace-pre-wrap break-words ${
                                        isMediaMsg && !isCallMsg ? "mt-1.5" : ""
                                      }`}
                                    >
                                      <DeskMessageText text={formattedBody.display} names={names}
                                        styles={formattedBody.display === m.body ? m.meta?.styles : null}
                                        link={m.mediaType === "link" ? m.mediaUrl : null}
                                        image={m.mediaType === "link" ? m.thumbUrl : null}
                                        preview={m.mediaType === "link" ? m.meta?.link : null} />
                                    </div>
                                  ) : null}
                                </>
                              )}
                              {last || receipt ? (
                                <div className={`mt-1 w-fit text-[11px] ${canEdit && accountOnline && !expired && !recalled ? "mr-6" : ""} ${bareMedia || m.mediaType === "sticker"
                                  ? "rounded-full bg-black/25 px-1.5 text-white" : "text-[#62738a]"}`}>
                                  {formatMsgTime(m.sentAt)}
                                  {receipt ? ` · ${receipt}` : ""}
                                </div>
                              ) : null}
                            </div>
                          </DeskMessageHover>
                        </div>
                      </div>
                      </Fragment>
                    );
                  })}
                  {timeline.length === 0 ? (
                    <p className="py-16 text-center text-[13px] text-zinc-400">
                      {selectedAccount?.phoneSyncPhase === "awaiting_confirm"
                        ? "Hãy xác nhận đồng bộ tin nhắn trên điện thoại Zalo"
                        : selectedAccount?.phoneSyncPhase === "importing" ||
                            selectedAccount?.phoneSyncPhase === "packaging"
                          ? "Đang đưa tin cũ từ điện thoại vào hội thoại…"
                          : selectedAccount?.status === "CONNECTED" &&
                              selectedAccount.historyCatchUpRunning
                            ? "Đang bắt tin từ hàng đợi Zalo… mở lại hội thoại sau vài giây"
                            : selectedAccount?.status !== "CONNECTED"
                              ? "Nick chưa kết nối — QR đăng nhập để bắt đầu lưu tin"
                              : "Chưa có tin Desk lưu cho hội thoại này"}
                    </p>
                  ) : null}
                </div>

                {expired ? (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#e5e7eb] bg-white p-3 text-sm">
                    <span>Đang xem tin đã lưu. Đăng nhập lại để gửi tin.</span>
                    <button type="button" disabled={!canEdit || busy} onClick={() => void startQr()}
                      className="rounded-lg bg-[#005ae0] px-3 py-2 text-white">Quét mã QR</button>
                  </div>
                ) : !canCreate ? (
                  <p className="border-t border-wewin-border bg-white p-3 text-sm text-zinc-600">Bạn không có quyền gửi tin nhắn.</p>
                ) : (
                <div className="relative shrink-0 border-t border-[#e6e8eb] bg-white">
                  {peerTyping ? (
                    <p className="px-3 pt-2 text-[12px] text-[#52647c]">
                      {peerTyping.fromName} đang soạn tin…
                    </p>
                  ) : null}
                  {replyQuote ? (
                    <div className="mx-3 mt-2 flex items-start gap-2 rounded-xl border border-[#d6e6ff] bg-[#f3f8ff] px-3 py-2">
                      <div className="min-w-0 flex-1 border-l-2 border-[#005ae0] pl-2">
                        <p className="truncate text-[12px] font-medium text-[#005ae0]">
                          Trả lời {messages.find(message => message.id === replyQuote.messageId)?.operator?.name ?? replyQuote.fromName}
                          {!replyQuote.msgId ? (
                            <span className="ml-1 font-normal text-amber-600">
                              (local — tin đồng bộ không quote Zalo)
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-[12px] text-[#52647c]">
                          {replyQuote.body}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-white"
                        title="Huỷ trả lời"
                        onClick={() => setReplyQuote(null)}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : null}
                  <input
                    ref={imageInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    accept="image/*,video/*"
                    onChange={(e) => {
                      addPendingFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.rar,.txt,.csv,image/*,video/*,.mp4,.mov,.webm"
                    onChange={(e) => {
                      addPendingFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  {selectedAccountId ? (
                    <DeskComposerDock
                      key={selectedConv.id}
                      ref={composerRef}
                      accountId={selectedAccountId}
                      conversationId={selectedConv.id}
                      conversationTitle={selectedConv.title}
                      groupId={groupId}
                      busy={busy}
                      pendingCount={pendingAttaches.length}
                      needMemberNames={needMemberNames && !infoOpen}
                      seedMembersRef={seededMembersRef}
                      attachSlot={
                        pendingAttaches.length > 0 ? (
                          <>
                            {pendingAttaches.length > 0 ? (
                              <div className="mx-3 mt-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] p-2">
                                <div className="mb-1.5 flex items-center justify-between px-0.5">
                                  <span className="text-[12px] font-medium text-zinc-500">
                                    Đính kèm {pendingAttaches.length}/{MAX_PENDING_ATTACH}
                                  </span>
                                  <button
                                    type="button"
                                    className="text-[12px] font-medium text-zinc-500 hover:text-rose-600"
                                    onClick={clearPendingAttaches}
                                  >
                                    Xóa tất cả
                                  </button>
                                </div>
                                <div className="flex gap-2 overflow-x-auto pb-1">
                                  {pendingAttaches.map((item, idx) => {
                                    const isImage = item.file.type.startsWith("image/");
                                    const isVideo = item.file.type.startsWith("video/");
                                    return (
                                      <div
                                        key={item.id}
                                        className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-white ring-1 ring-[#e5e7eb]"
                                      >
                                        {isImage && item.url ? (
                                          <button
                                            type="button"
                                            className="h-full w-full"
                                            title="Xem trước"
                                            onClick={() => {
                                              const items: LightboxItem[] =
                                                pendingAttaches
                                                  .filter(
                                                    (p) =>
                                                      p.url &&
                                                      (p.file.type.startsWith("image/") ||
                                                        p.file.type.startsWith("video/")),
                                                  )
                                                  .map((p) => ({
                                                    url: p.url,
                                                    title: p.file.name,
                                                    kind: p.file.type.startsWith("video/")
                                                      ? ("video" as const)
                                                      : ("image" as const),
                                                  }));
                                              const start = Math.max(
                                                0,
                                                items.findIndex((x) => x.url === item.url),
                                              );
                                              setLightbox({
                                                items:
                                                  items.length > 0
                                                    ? items
                                                    : [
                                                        {
                                                          url: item.url,
                                                          title: item.file.name,
                                                          kind: "image",
                                                        },
                                                      ],
                                                index: start >= 0 ? start : 0,
                                              });
                                            }}
                                          >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={item.url}
                                              alt={item.file.name}
                                              className="h-full w-full object-cover"
                                            />
                                          </button>
                                        ) : isVideo && item.url ? (
                                          <button
                                            type="button"
                                            className="relative h-full w-full"
                                            title="Xem trước"
                                            onClick={() =>
                                              setLightbox({
                                                items: [
                                                  {
                                                    url: item.url,
                                                    title: item.file.name,
                                                    kind: "video",
                                                  },
                                                ],
                                                index: 0,
                                              })
                                            }
                                          >
                                            <video
                                              src={item.url}
                                              className="h-full w-full object-cover"
                                              muted
                                              preload="metadata"
                                            />
                                            <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25 text-[11px] font-semibold text-white">
                                              ▶
                                            </span>
                                          </button>
                                        ) : (
                                          <div className="flex h-full flex-col items-center justify-center gap-1 px-1.5 text-center">
                                            <FileText className="h-5 w-5 text-[var(--zd-blue)]" />
                                            <span className="line-clamp-2 text-[10px] leading-tight text-zinc-600">
                                              {item.file.name}
                                            </span>
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75"
                                          title="Bỏ tệp"
                                          onClick={() => removePendingAttach(item.id)}
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                        <span className="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-black/45 px-1 text-[9px] text-white">
                                          {idx + 1}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : null}
                          </>
                        ) : null
                      }
                      onTyping={notifyTyping}
                      onPaste={onComposerPaste}
                      onSend={(payload) => void sendComposer(payload)}
                      onSendLike={() => void sendTextPayload("👍")}
                      onSendSticker={(sticker) => void sendSticker(sticker)}
                      onPickImages={() => imageInputRef.current?.click()}
                      onPickFiles={() => fileInputRef.current?.click()}
                      onOpenBoard={() => {
                        setPanelPreference(true);
                        setOpenBoard(groupId);
                      }}
                      onSessionExpired={() => void refreshAccounts()}
                      onMembersChange={(byId) => {
                        setMemberById((prev) => (prev === byId ? prev : byId));
                      }}
                    />
                  ) : null}
                </div>
                )}
              </>
            ) : (
              <div className="grid flex-1 place-items-center bg-[var(--zd-chat-bg)] text-center">
                <div>
                  <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-white text-[var(--zd-blue)] shadow-sm">
                    <MessageSquare className="h-7 w-7" />
                  </div>
                  <p className="text-[15px] font-medium text-[#081c36]">
                    Chọn một hội thoại để bắt đầu
                  </p>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    Giao diện Desk bám theo Zalo Web · unofficial (zca-js)
                  </p>
                </div>
              </div>
            )}
          </section>

          {selectedConv && infoOpen ? (
            <ConversationInfoPanel
              key={selectedConv.id}
              friendRevision={friendRevision}
              permissions={{ create: canCreate, update: canEdit, delete: canDelete }}
              messages={messages}
              onPreview={setLightbox}
              polls={polls}
              openBoard={openBoard === selectedConv.id}
              onBoardOpened={() => setOpenBoard(null)}
              conversationId={selectedConv.id}
              fallback={selectedConv}
              onClose={() => setPanelPreference(false)}
              onConversationPatch={(row) => {
                if (row.nickname !== selectedConv.nickname) invalidateCache(convCacheKey(row.accountId));
                patchConversation(row);
              }}
              onConversationRemoved={(removedId) => {
                setConversations((prev) =>
                  prev.filter((c) => c.id !== removedId),
                );
                setSelectedConvId((cur) => (cur === removedId ? null : cur));
                setMessages([]);
                setPanelPreference(null);
                setMemberCountByConv((prev) => {
                  const next = { ...prev };
                  delete next[removedId];
                  return next;
                });
              }}
              onOpenConversation={(row) => {
                setConversations((prev) => mergeConversations(prev, [row]));
                selectConversation(row);
                setPanelPreference(null);
              }}
              onMeta={({ memberCount, memberAvatarSample: sample, members, hasMoreMembers }) => {
                if (currentConversation.current !== selectedConv.id) return;
                seededMembersRef.current = {
                  conversationId: selectedConv.id,
                  rows: members,
                  more: hasMoreMembers,
                };
                composerRef.current?.receiveMembers(members, hasMoreMembers);
                if (memberCount != null) {
                  setMemberCountByConv((prev) => ({
                    ...prev,
                    [selectedConv.id]: memberCount,
                  }));
                }
                if (sample?.length) {
                  setMemberAvatarSample(sample);
                  setMemberAvatarsByConv((prev) => ({
                    ...prev,
                    [selectedConv.id]: sample,
                  }));
                }
              }}
            />
          ) : null}
        </>
      ) : tab === "friends" ? (
        <DeskFriendDirectory key={selectedAccountId} accountId={active && accountOnline && !expired ? selectedAccountId : null}
          accountName={selectedAccount?.displayName || selectedAccount?.label || "Zalo Desk"} revision={friendRevision} />
      ) : (
        <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white">
          <div className="flex h-[68px] items-center border-b border-[#e5e7eb] px-5">
            <h2 className="text-[17px] font-semibold text-[#081c36]">
              Danh bạ / CRM
            </h2>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-[#f7f8fa] text-[11px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Tên</th>
                  <th className="px-5 py-3">Zalo ID</th>
                  <th className="px-5 py-3">Stage</th>
                  <th className="px-5 py-3">Tags</th>
                  <th className="px-5 py-3">Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr
                    key={c.id}
                    className="border-t border-[#eef0f2] hover:bg-[#f8fafc]"
                  >
                    <td className="px-5 py-2.5 font-medium text-[#081c36]">
                      {c.displayName}
                    </td>
                    <td className="px-5 py-2.5 font-mono text-xs text-zinc-500">
                      {c.zaloUserId}
                    </td>
                    <td className="px-5 py-2.5">
                      <select
                        disabled={!canEdit}
                        value={c.pipelineStage}
                        onChange={(e) =>
                          void patchContact(c.id, {
                            pipelineStage: e.target.value,
                          })
                        }
                        className="rounded-lg border border-[#e5e7eb] bg-white px-2 py-1 text-xs"
                      >
                        {STAGES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-5 py-2.5">
                      <input
                        disabled={!canEdit}
                        defaultValue={c.tags.join(", ")}
                        onBlur={(e) => {
                          const tags = e.target.value
                            .split(",")
                            .map((t) => t.trim())
                            .filter(Boolean)
                            .slice(0, 20);
                          void patchContact(c.id, { tags });
                        }}
                        className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1 text-xs"
                        placeholder="tag1, tag2"
                      />
                    </td>
                    <td className="px-5 py-2.5">
                      <input
                        disabled={!canEdit}
                        defaultValue={c.notes ?? ""}
                        onBlur={(e) =>
                          void patchContact(c.id, {
                            notes: e.target.value.slice(0, 2000) || null,
                          })
                        }
                        className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1 text-xs"
                      />
                    </td>
                  </tr>
                ))}
                {contacts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-16 text-center text-[13px] text-zinc-400"
                    >
                      Chưa có contact — sẽ tự tạo khi có tin DM inbound
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Nick / QR side panel */}
      {nickPanelOpen ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30">
          <button
            type="button"
            className="absolute inset-0 cursor-default"
            aria-label="Đóng"
            onClick={() => setNickPanelOpen(false)}
          />
          <div className="relative z-10 flex h-full w-full max-w-[360px] flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
              <div>
                <div className="text-[15px] font-semibold text-[#081c36]">
                  Nick Zalo
                </div>
                <div className="text-[12px] text-zinc-500">
                  Unofficial · rủi ro ToS/ban
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNickPanelOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#f0f2f5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
              {(branchSlot || personal ? slotAccounts : accounts).map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => selectAccount(a)}
                    className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${
                      selectedAccountId === a.id
                        ? "bg-[var(--zd-blue-soft)]"
                        : "hover:bg-[#f5f6f8]"
                    }`}
                  >
                    <div className="relative">
                      <ZaloAvatar
                        name={a.displayName || a.label}
                        avatarUrl={a.avatarUrl}
                        sizeClass="h-11 w-11"
                      />
                      <span
                        className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-white ${statusDotClass(a.status)}`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-[#081c36]">
                        {a.displayName || a.label}
                      </div>
                      <div className="text-[12px] text-zinc-500">
                        {a.status === "CONNECTED"
                          ? "Đã kết nối"
                          : a.status === "PENDING_QR"
                            ? "Chờ quét QR"
                            : a.status === "ERROR"
                              ? "Lỗi"
                              : "Ngắt"}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
              {(branchSlot || personal ? slotAccounts : accounts).length === 0 ? (
                <li className="py-10 text-center text-[13px] text-zinc-400">
                  {canAddAccount
                    ? `Chưa có nick${branchSlot ? ` ${branchSlot}` : personal ? " cá nhân" : ""} — bấm + trên thanh tab`
                    : branchSlot
                      ? `Chưa có nick ${branchSlot}`
                      : "Chưa có nick — bấm + trên thanh tab"}
                </li>
              ) : null}
            </ul>

            {selectedAccount ? (
              <div className="space-y-2 border-t border-[#e5e7eb] p-3">
                {qr ? (
                  <div className="rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        qr.startsWith("data:")
                          ? qr
                          : `data:image/png;base64,${qr}`
                      }
                      alt="QR Zalo — quét bằng app Zalo"
                      className="mx-auto w-full max-w-[220px] rounded-lg bg-white"
                    />
                    <p className="mt-2 text-center text-[11px] text-zinc-500">
                      Mở Zalo trên điện thoại → Quét mã QR
                    </p>
                  </div>
                ) : busy ? (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] py-8 text-[12px] text-zinc-500">
                    <Loader2 className="h-5 w-5 animate-spin text-[var(--zd-blue)]" />
                    Đang lấy mã QR từ Zalo… (tối đa ~20s)
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={!canEdit || busy}
                  onClick={() => void startQr()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--zd-blue)] px-3 py-2.5 text-[13px] font-medium text-white disabled:opacity-60"
                >
                  <QrCode className="h-4 w-4" />
                  {busy ? "Đang tạo QR…" : qr ? "Lấy QR mới" : "QR đăng nhập"}
                </button>
                <button
                  type="button"
                  disabled={!canEdit || busy}
                  onClick={() => void disconnect(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#ebecf0] px-3 py-2.5 text-[13px] font-medium text-[#081c36]"
                >
                  <Unplug className="h-4 w-4" />
                  Ngắt kết nối
                </button>
                {isAdmin && canDelete ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void deleteAccount()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2.5 text-[13px] font-medium text-rose-600 ring-1 ring-rose-200 disabled:opacity-60"
                  >
                    <Trash2 className="h-4 w-4" />
                    Xoá tài khoản
                  </button>
                ) : null}
                {isAdmin && canViewAccounts ? (
                  <a href="/admin/accounts" className="flex w-full items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2.5 text-[13px] font-medium text-[#081c36] ring-1 ring-[#e5e7eb]">
                    <Users className="h-4 w-4" />
                    Phân quyền theo cơ sở
                  </a>
                ) : null}
                {selectedAccount.lastError ? (
                  <p className="text-[11px] text-rose-600">
                    {selectedAccount.lastError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {forwardMsg ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/35 p-4">
          <div className="flex max-h-[min(80vh,560px)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#eef0f2] px-4 py-3">
              <h3 className="text-[15px] font-semibold text-[#081c36]">
                Chuyển tiếp tin nhắn
              </h3>
              <button
                type="button"
                className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#f0f2f5]"
                onClick={closeForwardDialog}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="truncate border-b border-[#eef0f2] px-4 py-2 text-[12px] text-[#52647c]">
              {formatMessage(forwardMsg).display ||
                forwardMsg.body ||
                "[Tin nhắn]"}
            </p>
            <div className="border-b border-[#eef0f2] px-3 py-2">
              <label className="flex items-center gap-2 rounded-full bg-[#ebecf0] px-3 py-2 text-sm text-zinc-500">
                <Search className="h-4 w-4 shrink-0" />
                <input
                  value={forwardSearch}
                  onChange={(e) => setForwardSearch(e.target.value)}
                  placeholder="Tìm theo tên"
                  autoFocus
                  className="w-full bg-transparent text-[13px] text-[#081c36] outline-none placeholder:text-zinc-400"
                />
              </label>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {forwardRows.length === 0 ? (
                <p className="px-2.5 py-6 text-center text-[13px] text-[#52647c]">
                  {forwardListLoading
                    ? "Đang tải danh sách…"
                    : forwardSearch.trim()
                      ? "Không tìm thấy người liên hệ"
                      : "Chưa có hội thoại để chuyển tiếp"}
                </p>
              ) : (
                forwardRows.map((c) => {
                  const checked = forwardTargets.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#f3f8ff] ${
                        checked ? "bg-[#f3f8ff]" : ""
                      }`}
                      onClick={() => {
                        setForwardTargets((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else if (next.size < 20) next.add(c.id);
                          return next;
                        });
                      }}
                    >
                      <span
                        className={`grid h-5 w-5 place-items-center rounded border text-[11px] ${
                          checked
                            ? "border-[#005ae0] bg-[#005ae0] text-white"
                            : "border-[#c9d0d8] bg-white text-transparent"
                        }`}
                      >
                        ✓
                      </span>
                      <DeskThreadAvatar
                        name={c.title}
                        avatarUrl={c.avatarUrl}
                        sizeClass="h-9 w-9"
                        textClass="text-[10px]"
                      />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-[#081c36]">
                        {c.title}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[#eef0f2] px-4 py-3">
              <button
                type="button"
                className="rounded-lg px-3 py-2 text-[13px] text-zinc-600 hover:bg-[#f0f2f5]"
                onClick={closeForwardDialog}
              >
                Huỷ
              </button>
              <button
                type="button"
                disabled={forwardTargets.size === 0 || msgActionBusy}
                className="rounded-lg bg-[#005ae0] px-3 py-2 text-[13px] font-medium text-white disabled:opacity-40"
                onClick={() => void submitForward()}
              >
                Chuyển tiếp{forwardTargets.size ? ` (${forwardTargets.size})` : ""}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {lightbox ? (
        <MediaLightbox
          items={lightbox.items}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndexChange={(next) =>
            setLightbox((prev) => (prev ? { ...prev, index: next } : prev))
          }
        />
      ) : null}
    </div>
    </FriendContext.Provider>
  );
}
