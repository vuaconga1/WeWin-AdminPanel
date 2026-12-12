"use client";

import {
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
  ChevronRight,
  Contact,
  FileText,
  Info,
  Link2,
  Loader2,
  MessageSquare,
  Paperclip,
  Pin,
  Plus,
  QrCode,
  Search,
  Send,
  Settings2,
  Smile,
  Unplug,
  Users,
  X,
} from "lucide-react";
import { ConversationInfoPanel } from "@/components/zalo-desk/conversation-info-panel";
import { DeskThreadAvatar } from "@/components/zalo-desk/desk-thread-avatar";
import { ZaloDeskQrLogin } from "@/components/zalo-desk/zalo-desk-qr-login";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { useZaloDeskSocket } from "@/hooks/use-zalo-desk-socket";
import type {
  ZaloDeskAccountDto,
  ZaloDeskConversationDto,
  ZaloDeskMessageDto,
} from "@/lib/zalo-desk/realtime-events";
import { canManageZaloDeskGrants } from "@/lib/zalo-desk/access-client";
import { peekCache, setCache } from "@/lib/client-cache";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";

const CONV_LIST_TTL_MS = 30_000;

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

type GrantUser = {
  userId: string;
  username: string;
  fullName: string | null;
  email: string | null;
  role: string;
};

type LeanUser = {
  id: string;
  username: string;
  fullName: string | null;
  email: string | null;
  role: string;
};

const STAGES = ["NEW", "CONTACTED", "INTERESTED", "CONVERTED", "LOST"] as const;

type Props = { userRole: string };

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

function statusDotClass(status: string): string {
  if (status === "CONNECTED") return "bg-emerald-500";
  if (status === "PENDING_QR") return "bg-amber-400";
  if (status === "ERROR") return "bg-rose-500";
  return "bg-zinc-400";
}

type StickerItem = {
  id: number;
  cateId: number;
  type: number;
  text: string;
  thumbUrl: string;
};

function isVisualMedia(mediaType: string | null | undefined): boolean {
  return (
    mediaType === "sticker" ||
    mediaType === "image" ||
    mediaType === "gif" ||
    mediaType === "video"
  );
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

function mergeConversations(
  prev: ZaloDeskConversationDto[],
  incoming: ZaloDeskConversationDto[],
): ZaloDeskConversationDto[] {
  const map = new Map<string, ZaloDeskConversationDto>();
  for (const row of prev) map.set(row.id, row);
  for (const row of incoming) {
    const existing = map.get(row.id);
    map.set(row.id, {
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
  return sortConversations([...map.values()]);
}

type PreviewKind = "image" | "video";

type LightboxItem = {
  url: string;
  title?: string;
  kind: PreviewKind;
};

const MAX_PENDING_ATTACH = 10;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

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

function MediaLightbox({
  items,
  index,
  onClose,
  onIndexChange,
}: {
  items: LightboxItem[];
  index: number;
  onClose: () => void;
  onIndexChange: (next: number) => void;
}) {
  const item = items[index];
  if (!item) return null;
  const hasMany = items.length > 1;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && hasMany) {
        onIndexChange((index - 1 + items.length) % items.length);
      }
      if (e.key === "ArrowRight" && hasMany) {
        onIndexChange((index + 1) % items.length);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasMany, index, items.length, onClose, onIndexChange]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Xem trước"
      onClick={onClose}
    >
      <button
        type="button"
        className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
        title="Đóng"
        onClick={onClose}
      >
        <X className="h-5 w-5" />
      </button>
      {hasMany ? (
        <>
          <button
            type="button"
            className="absolute left-3 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
            title="Trước"
            onClick={(e) => {
              e.stopPropagation();
              onIndexChange((index - 1 + items.length) % items.length);
            }}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            className="absolute right-3 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
            title="Sau"
            onClick={(e) => {
              e.stopPropagation();
              onIndexChange((index + 1) % items.length);
            }}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      ) : null}
      <div
        className="relative max-h-[90vh] max-w-[min(960px,92vw)]"
        onClick={(e) => e.stopPropagation()}
      >
        {item.kind === "video" ? (
          <video
            src={item.url}
            controls
            autoPlay
            className="max-h-[85vh] max-w-full rounded-lg bg-black"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.url}
            alt={item.title || "Preview"}
            className="max-h-[85vh] max-w-full rounded-lg object-contain"
            referrerPolicy="no-referrer"
          />
        )}
        {item.title || hasMany ? (
          <div className="mt-2 text-center text-[13px] text-white/80">
            {item.title ? <span>{item.title}</span> : null}
            {hasMany ? (
              <span className={item.title ? " ml-2" : ""}>
                {index + 1}/{items.length}
              </span>
            ) : null}
          </div>
        ) : null}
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
}: {
  mediaType: string | null;
  mediaUrl: string | null;
  body: string;
  localPreview?: string | null;
  onPreview?: (item: LightboxItem) => void;
}) {
  const src = localPreview || mediaUrl;
  if (!src) {
    if (mediaType === "sticker" || mediaType === "image" || mediaType === "video") {
      return (
        <div className="text-[13px] text-zinc-500">{body || `[${mediaType}]`}</div>
      );
    }
    return null;
  }

  if (mediaType === "sticker") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt="Sticker"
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
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={body || "Image"}
          className="max-h-[280px] max-w-full rounded-lg object-contain"
          referrerPolicy="no-referrer"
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
          className="max-h-[280px] max-w-full rounded-lg bg-black"
          preload="metadata"
          muted
        />
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="rounded-full bg-black/55 px-3 py-1 text-[12px] font-semibold text-white">
            ▶ Xem
          </span>
        </span>
      </button>
    );
  }

  if (mediaType === "voice") {
    return <audio src={src} controls className="max-w-full" preload="metadata" />;
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-[12px] text-[var(--zd-blue)] underline"
    >
      <Link2 className="h-3 w-3" />
      {body || "Tệp đính kèm"}
    </a>
  );
}

export function ZaloDeskApp({ userRole }: Props) {
  const isAdmin = canManageZaloDeskGrants(userRole);
  const [accounts, setAccounts] = useState<ZaloDeskAccountDto[]>([]);
  const [accountsReady, setAccountsReady] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ZaloDeskConversationDto[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ZaloDeskMessageDto[]>([]);
  const [text, setText] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loginBootRef = useRef(false);
  const [tab, setTab] = useState<"chat" | "crm">("chat");
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [grantsOpen, setGrantsOpen] = useState(false);
  const [nickPanelOpen, setNickPanelOpen] = useState(false);
  const [grantUsers, setGrantUsers] = useState<LeanUser[]>([]);
  const [selectedGrantIds, setSelectedGrantIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [stickerOpen, setStickerOpen] = useState(false);
  const [stickerQuery, setStickerQuery] = useState("hello");
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [stickersLoading, setStickersLoading] = useState(false);
  const [localMediaPreview, setLocalMediaPreview] = useState<
    Record<string, string>
  >({});
  const [pendingAttaches, setPendingAttaches] = useState<PendingAttach[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<{
    items: LightboxItem[];
    index: number;
  } | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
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
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const friendsSyncedFor = useRef<string | null>(null);
  const listSyncedAtRef = useRef<string | null>(null);
  const hadConvQueryRef = useRef(false);
  const dragDepthRef = useRef(0);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? null;
  const selectedConv = conversations.find((c) => c.id === selectedConvId) ?? null;
  const accountOnline = selectedAccount?.status === "CONNECTED";
  const hasConnectedAccount = accounts.some((a) => a.status === "CONNECTED");
  const showLoginGate = accountsReady && !hasConnectedAccount;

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
    setConversations([]);
    setSelectedConvId(null);
    setMessages([]);
    setInfoOpen(false);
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

  // Server-side search (q=) — keep local filter as instant fallback while typing.
  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.preview || "").toLowerCase().includes(q) ||
        c.threadId.includes(q),
    );
  }, [conversations, search]);

  const refreshAccounts = useCallback(async () => {
    const res = await fetch("/api/zalo-desk/accounts", { credentials: "include" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.code || "LOAD_ACCOUNTS_FAILED");
    setAccounts(data.accounts);
    return data.accounts as ZaloDeskAccountDto[];
  }, []);

  const refreshConversations = useCallback(
    async (
      accountId: string,
      opts?: { syncFriends?: boolean; q?: string; replace?: boolean },
    ) => {
      const syncFriends = Boolean(opts?.syncFriends);
      const q = opts?.q?.trim() || "";
      const replace = Boolean(opts?.replace) || Boolean(q) || syncFriends;
      const since = !replace && !q ? listSyncedAtRef.current : null;
      const qs = new URLSearchParams({
        accountId,
        take: "200",
        ...(syncFriends ? { syncFriends: "1" } : {}),
        ...(q ? { q } : {}),
        ...(since ? { since } : {}),
      });
      const res = await fetch(`/api/zalo-desk/conversations?${qs}`, {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "LOAD_CONV_FAILED");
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
            ? sortConversations(rows)
            : sortConversations(mergeConversations(prev, rows));
        if (!q) setCache(convCacheKey(accountId), next, CONV_LIST_TTL_MS);
        return next;
      });
      if (syncFriends) friendsSyncedFor.current = accountId;
    },
    [],
  );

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

  const refreshMessages = useCallback(async (conversationId: string) => {
    const res = await fetch(
      `/api/zalo-desk/conversations/${conversationId}/messages`,
      { credentials: "include" },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.code || "LOAD_MSG_FAILED");
    setMessages(data.messages);
    if (data.senderAvatars && typeof data.senderAvatars === "object") {
      const incoming = data.senderAvatars as Record<string, string | null>;
      setSenderAvatars((prev) => {
        const next = { ...prev };
        for (const [id, url] of Object.entries(incoming)) {
          if (url || next[id] == null) next[id] = url;
        }
        return next;
      });
    }
    // Opening a thread marks it read on the server — refresh sidebar badge.
    refreshSidebarNotices();
  }, []);

  const refreshContacts = useCallback(async () => {
    const res = await fetch("/api/zalo-desk/contacts?take=80", {
      credentials: "include",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.code || "LOAD_CONTACTS_FAILED");
    setContacts(data.contacts);
  }, []);

  useEffect(() => {
    void refreshAccounts()
      .then((list) => {
        const connected = list.find((a) => a.status === "CONNECTED");
        const pick = connected ?? list[0];
        if (pick) {
          setSelectedAccountId((prev) => prev ?? pick.id);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "LOAD_FAILED"))
      .finally(() => setAccountsReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedAccountId || !accountOnline) {
      clearConversationUi();
      return;
    }
    const needFriendSync = friendsSyncedFor.current !== selectedAccountId;
    listSyncedAtRef.current = null;
    const cached = peekCache<ZaloDeskConversationDto[]>(
      convCacheKey(selectedAccountId),
    );
    if (cached?.length) setConversations(sortConversations(cached));
    void refreshConversations(selectedAccountId, {
      syncFriends: needFriendSync,
    }).catch((e) =>
      setError(e instanceof Error ? e.message : "LOAD_CONV_FAILED"),
    );
    // Backup poll: DB only — never re-sync friends (prevents list reshuffle).
    const t = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshConversations(selectedAccountId, {
        syncFriends: false,
      }).catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clear helpers are stable enough per render
  }, [selectedAccountId, accountOnline, refreshConversations]);

  useEffect(() => {
    clearPendingAttaches();
    setSenderAvatars({});
    setMemberAvatarSample([]);
    setDragOver(false);
    dragDepthRef.current = 0;
    if (!selectedConvId) {
      setMessages([]);
      setInfoOpen(false);
      return;
    }
    void refreshMessages(selectedConvId).catch((e) =>
      setError(e instanceof Error ? e.message : "LOAD_MSG_FAILED"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on conversation switch
  }, [selectedConvId, refreshMessages]);

  useEffect(() => {
    if (tab !== "crm") return;
    void refreshContacts().catch((e) =>
      setError(e instanceof Error ? e.message : "LOAD_CONTACTS_FAILED"),
    );
  }, [tab, refreshContacts]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, selectedConvId]);

  useEffect(() => {
    if (!selectedAccountId || selectedAccount?.status !== "PENDING_QR") return;
    const t = window.setInterval(() => {
      void fetch(`/api/zalo-desk/accounts/${selectedAccountId}/qr`, {
        credentials: "include",
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.account) {
            setAccounts((prev) =>
              prev.map((a) => (a.id === data.account.id ? data.account : a)),
            );
          }
          if (data.qrImageBase64) setQr(data.qrImageBase64);
        })
        .catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(t);
  }, [selectedAccountId, selectedAccount?.status]);

  useZaloDeskSocket(selectedAccountId, selectedConvId, {
    onAccountStatus: (payload) => {
      setAccounts((prev) => {
        const i = prev.findIndex((a) => a.id === payload.account.id);
        if (i < 0) return [payload.account, ...prev];
        const next = [...prev];
        next[i] = payload.account;
        return next;
      });
      if (payload.account.status === "CONNECTED") {
        setSelectedAccountId(payload.account.id);
        setQr(null);
        setNickPanelOpen(false);
        return;
      }
      if (payload.account.id === selectedAccountId) {
        setQr(payload.qrImageBase64 ?? null);
        clearConversationUi();
      }
    },
    onConversationUpsert: (row) => {
      if (row.accountId !== selectedAccountId) return;
      if (selectedAccount?.status !== "CONNECTED") return;
      setConversations((prev) => mergeConversations(prev, [row]));
    },
    onMessageNew: (payload) => {
      if (selectedAccount?.status !== "CONNECTED") return;
      if (payload.conversationId === selectedConvId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.message.id)) return prev;
          return [...prev, payload.message].sort((a, b) =>
            a.sentAt.localeCompare(b.sentAt),
          );
        });
      }
      if (payload.conversation.accountId === selectedAccountId) {
        setConversations((prev) =>
          mergeConversations(prev, [payload.conversation]),
        );
      }
      if (
        payload.message.direction === "IN" &&
        payload.conversationId !== selectedConvId
      ) {
        refreshSidebarNotices();
      }
    },
  });

  async function createAccount(opts?: { openPanel?: boolean }) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/zalo-desk/accounts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Nick mới" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "CREATE_FAILED");
      setAccounts((prev) => [data.account, ...prev]);
      setSelectedAccountId(data.account.id);
      if (opts?.openPanel !== false && !showLoginGate) {
        setNickPanelOpen(true);
      }
      return data.account as ZaloDeskAccountDto;
    } catch (e) {
      setError(e instanceof Error ? e.message : "CREATE_FAILED");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function startQr(
    accountId?: string | null,
    opts?: { openPanel?: boolean },
  ) {
    const id = accountId ?? selectedAccountId;
    if (!id) return;
    setBusy(true);
    setError(null);
    setQr(null);
    if (opts?.openPanel !== false && !showLoginGate) {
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
      let accountId = selectedAccountId ?? list[0]?.id ?? null;

      if (!accountId) {
        setBusy(true);
        const res = await fetch("/api/zalo-desk/accounts", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: "Nick mới" }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.code || "CREATE_FAILED");
        const created = data.account as ZaloDeskAccountDto;
        list = [created];
        setAccounts(list);
        accountId = created.id;
        setSelectedAccountId(accountId);
        setBusy(false);
      } else if (!selectedAccountId) {
        setSelectedAccountId(accountId);
      }

      setBusy(true);
      setQr(null);
      const qrRes = await fetch(`/api/zalo-desk/accounts/${accountId}/qr/start`, {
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
      loginBootRef.current = false;
      setError(e instanceof Error ? e.message : "QR_FAILED");
      setQr(null);
    } finally {
      setBusy(false);
    }
  }, [accounts, selectedAccountId]);

  useEffect(() => {
    if (hasConnectedAccount) {
      loginBootRef.current = false;
      setNickPanelOpen(false);
      return;
    }
    if (!accountsReady || loginBootRef.current) return;
    loginBootRef.current = true;
    void bootstrapQrLogin();
  }, [accountsReady, hasConnectedAccount, bootstrapQrLogin]);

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
      setAccounts((prev) =>
        prev.map((a) => (a.id === data.account.id ? data.account : a)),
      );
      setQr(null);
      clearConversationUi();
    } catch (e) {
      setError(e instanceof Error ? e.message : "DISCONNECT_FAILED");
    } finally {
      setBusy(false);
    }
  }

  async function sendTextPayload(payload: string): Promise<boolean> {
    if (!selectedConvId || !payload) return false;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/send`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: payload }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "SEND_FAILED");
      setMessages((prev) =>
        prev.some((m) => m.id === data.message.id)
          ? prev
          : [...prev, data.message],
      );
      composerRef.current?.focus();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "SEND_FAILED");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendText() {
    const payload = text.trim();
    if (!payload) return;
    setText("");
    const ok = await sendTextPayload(payload);
    if (!ok) setText(payload);
  }

  async function sendMedia(
    file: File,
    opts?: { caption?: string; manageBusy?: boolean },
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
      if (opts?.caption) form.set("caption", opts.caption);
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/send-media`,
        { method: "POST", credentials: "include", body: form },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.code || "SEND_MEDIA_FAILED");
      }
      const msg = data.message as ZaloDeskMessageDto;
      if (localUrl) {
        setLocalMediaPreview((prev) => ({ ...prev, [msg.id]: localUrl }));
      }
      setMessages((prev) =>
        prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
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

  function onComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!selectedConvId || busy) return;
    const files = filesFromClipboard(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    addPendingFiles(files);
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

  async function sendComposer() {
    if (!selectedConvId || busy) return;
    const attaches = pendingAttaches;
    const caption = text.trim();
    if (attaches.length === 0 && !caption) return;

    if (attaches.length > 0) {
      setBusy(true);
      setError(null);
      try {
        for (let i = 0; i < attaches.length; i++) {
          const item = attaches[i]!;
          const ok = await sendMedia(item.file, {
            caption: i === 0 ? caption : undefined,
            manageBusy: false,
          });
          if (!ok) {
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
        if (caption) setText("");
      } finally {
        setBusy(false);
      }
      return;
    }

    await sendText();
  }

  async function searchStickers(q: string) {
    if (!selectedAccountId) return;
    const query = q.trim();
    if (!query) return;
    setStickersLoading(true);
    try {
      const res = await fetch(
        `/api/zalo-desk/stickers?accountId=${encodeURIComponent(selectedAccountId)}&q=${encodeURIComponent(query)}&take=16`,
        { credentials: "include" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.code || "STICKERS_FAILED");
      setStickers(data.stickers ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "STICKERS_FAILED");
      setStickers([]);
    } finally {
      setStickersLoading(false);
    }
  }

  async function sendSticker(sticker: StickerItem) {
    if (!selectedConvId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/zalo-desk/conversations/${selectedConvId}/send-sticker`,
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
      if (!res.ok) {
        throw new Error(data.message || data.code || "SEND_STICKER_FAILED");
      }
      setMessages((prev) =>
        prev.some((m) => m.id === data.message.id)
          ? prev
          : [...prev, data.message],
      );
      setStickerOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "SEND_STICKER_FAILED");
    } finally {
      setBusy(false);
    }
  }

  async function openGrants() {
    if (!selectedAccountId || !isAdmin) return;
    setGrantsOpen(true);
    const [usersRes, grantsRes] = await Promise.all([
      fetch("/api/zalo-desk/users", { credentials: "include" }),
      fetch(`/api/zalo-desk/accounts/${selectedAccountId}/grants`, {
        credentials: "include",
      }),
    ]);
    const usersData = await usersRes.json();
    const grantsData = await grantsRes.json();
    if (usersRes.ok) setGrantUsers(usersData.users);
    if (grantsRes.ok) {
      setSelectedGrantIds(
        new Set((grantsData.grants as GrantUser[]).map((g) => g.userId)),
      );
    }
  }

  async function saveGrants() {
    if (!selectedAccountId) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/zalo-desk/accounts/${selectedAccountId}/grants`,
        {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: [...selectedGrantIds] }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.code || "SAVE_GRANTS_FAILED");
      setGrantsOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "SAVE_GRANTS_FAILED");
    } finally {
      setBusy(false);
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
      void fetch(`/api/zalo-desk/accounts/${a.id}/qr`, {
        credentials: "include",
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.qrImageBase64) setQr(data.qrImageBase64);
          if (data.account) {
            setAccounts((prev) =>
              prev.map((x) => (x.id === data.account.id ? data.account : x)),
            );
          }
        })
        .catch(() => undefined);
    }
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

  if (showLoginGate) {
    return (
      <ZaloDeskQrLogin
        qr={qr}
        busy={busy}
        error={error}
        accounts={accounts}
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
      />
    );
  }

  return (
    <div
      className="flex h-full min-h-0 overflow-hidden bg-white"
      style={
        {
          "--zd-blue": "#0068ff",
          "--zd-blue-soft": "#e8f3ff",
          "--zd-blue-bubble": "#dbebff",
          "--zd-rail": "#0091ff",
          "--zd-chat-bg": "#eef0f1",
        } as CSSProperties
      }
    >
      {/* Zalo-like icon rail */}
      <aside className="flex w-[64px] shrink-0 flex-col items-center bg-[var(--zd-rail)] py-3 text-white">
        <div className="mb-4 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-sm font-bold tracking-tight">
          Z
        </div>
        <nav className="flex flex-1 flex-col items-center gap-1">
          <button
            type="button"
            title="Tin nhắn"
            onClick={() => setTab("chat")}
            className={`grid h-11 w-11 place-items-center rounded-xl transition ${
              tab === "chat" ? "bg-white/25" : "hover:bg-white/15"
            }`}
          >
            <MessageSquare className="h-5 w-5" />
          </button>
          <button
            type="button"
            title="Danh bạ / CRM"
            onClick={() => setTab("crm")}
            className={`grid h-11 w-11 place-items-center rounded-xl transition ${
              tab === "crm" ? "bg-white/25" : "hover:bg-white/15"
            }`}
          >
            <Contact className="h-5 w-5" />
          </button>
          <button
            type="button"
            title="Nick Zalo"
            onClick={() => setNickPanelOpen(true)}
            className={`grid h-11 w-11 place-items-center rounded-xl transition ${
              nickPanelOpen ? "bg-white/25" : "hover:bg-white/15"
            }`}
          >
            <Settings2 className="h-5 w-5" />
          </button>
        </nav>

        <div className="mt-auto flex flex-col items-center gap-2">
          {accounts.slice(0, 4).map((a) => (
            <button
              key={a.id}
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
          ))}
          <button
            type="button"
            title="Thêm nick"
            disabled={busy}
            onClick={() => void createAccount()}
            className="grid h-9 w-9 place-items-center rounded-full bg-white/15 hover:bg-white/25"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {tab === "chat" ? (
        <>
          {/* Conversation list */}
          <section className="flex w-[min(100%,340px)] shrink-0 flex-col border-r border-[#e5e7eb] bg-white">
            <div className="border-b border-[#eef0f2] px-3 pb-3 pt-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h1 className="text-[17px] font-semibold text-[#081c36]">
                  Chat
                </h1>
                <button
                  type="button"
                  title="QR đăng nhập nick"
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
                </p>
              ) : null}
            </div>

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

            <ul className="min-h-0 flex-1 overflow-y-auto">
              {filteredConversations.map((c) => {
                const active = selectedConvId === c.id;
                const pinned = Boolean(c.pinned);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedConvId(c.id)}
                      className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition ${
                        active
                          ? "bg-[var(--zd-blue-soft)]"
                          : pinned
                            ? "bg-[#eef3f9] hover:bg-[#e6edf6]"
                            : "hover:bg-[#f5f6f8]"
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
                            {c.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-zinc-400">
                            {formatConvTime(c.updatedAt, c.preview)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] text-zinc-500">
                            {c.preview ||
                              (c.threadType === "GROUP" ? "Nhóm" : "Tin nhắn")}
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
                  </li>
                );
              })}
              {!selectedAccountId ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  Chọn nick ở thanh trái để bắt đầu
                </li>
              ) : !accountOnline ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  Nick đã ngắt kết nối — QR đăng nhập để xem lại hội thoại
                </li>
              ) : filteredConversations.length === 0 ? (
                <li className="px-4 py-16 text-center text-[13px] text-zinc-400">
                  {search.trim()
                    ? "Không tìm thấy hội thoại"
                    : "Chưa có hội thoại — kết nối QR rồi chat trên Zalo"}
                </li>
              ) : null}
            </ul>
          </section>

          {/* Thread */}
          <section
            className="relative flex min-w-0 flex-1 flex-col bg-white"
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
                <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-[#e5e7eb] px-4">
                  <DeskThreadAvatar
                    name={selectedConv.title}
                    avatarUrl={selectedConv.avatarUrl}
                    memberAvatars={memberAvatarSample}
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
                    <button
                      type="button"
                      onClick={() => setInfoOpen((v) => !v)}
                      className={`grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f0f2f5] ${
                        infoOpen
                          ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                          : ""
                      }`}
                      title="Thông tin"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </div>
                </header>

                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-[var(--zd-chat-bg)] px-4 py-4">
                  {messages.map((m) => {
                    const out = m.direction === "OUT";
                    const visual = isVisualMedia(m.mediaType);
                    const localPreview = localMediaPreview[m.id] ?? null;
                    const hasMedia = Boolean(m.mediaUrl || localPreview);
                    const showText =
                      !visual ||
                      (m.body &&
                        m.body !== "[Sticker]" &&
                        m.body !== "[Image]" &&
                        m.body !== "[GIF]" &&
                        m.body !== "[Video]" &&
                        !m.body.startsWith("[File]"));
                    return (
                      <div
                        key={m.id}
                        className={`flex items-end gap-2 ${out ? "justify-end" : "justify-start"}`}
                      >
                        {!out ? (
                          <ZaloAvatar
                            name={m.fromName || selectedConv.title}
                            avatarUrl={
                              selectedConv.threadType === "USER"
                                ? selectedConv.avatarUrl ||
                                  senderAvatars[m.fromId] ||
                                  senderAvatars[selectedConv.threadId]
                                : senderAvatars[m.fromId]
                            }
                            sizeClass="h-7 w-7"
                            textClass="text-[9px]"
                          />
                        ) : null}
                        <div
                          className={`max-w-[min(72%,520px)] text-[14px] leading-snug ${
                            m.mediaType === "sticker"
                              ? "bg-transparent p-0 shadow-none"
                              : `rounded-2xl px-3 py-2 shadow-sm ${
                                  out
                                    ? "rounded-br-md bg-[var(--zd-blue-bubble)] text-[#081c36]"
                                    : "rounded-bl-md bg-white text-[#081c36]"
                                }`
                          }`}
                        >
                          {!out && selectedConv.threadType === "GROUP" ? (
                            <div className="mb-0.5 text-[11px] font-semibold text-[var(--zd-blue)]">
                              {m.fromName}
                            </div>
                          ) : null}
                          {hasMedia || visual ? (
                            <MessageMedia
                              mediaType={m.mediaType}
                              mediaUrl={m.mediaUrl}
                              body={m.body}
                              localPreview={localPreview}
                              onPreview={(item) =>
                                setLightbox({ items: [item], index: 0 })
                              }
                            />
                          ) : null}
                          {showText ? (
                            <div
                              className={`whitespace-pre-wrap break-words ${hasMedia || visual ? "mt-1" : ""}`}
                            >
                              {m.body}
                            </div>
                          ) : null}
                          <div
                            className={`mt-1 text-right text-[10px] ${
                              out ? "text-[#5b7a99]" : "text-zinc-400"
                            }`}
                          >
                            {formatMsgTime(m.sentAt)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {messages.length === 0 ? (
                    <p className="py-16 text-center text-[13px] text-zinc-400">
                      {selectedAccount?.status === "CONNECTED" &&
                      !selectedAccount.historySyncedAt
                        ? "Đang bắt tin từ hàng đợi Zalo… mở lại hội thoại sau vài giây"
                        : selectedAccount?.status !== "CONNECTED"
                          ? "Nick chưa kết nối — QR đăng nhập để bắt đầu lưu tin"
                          : "Chưa có tin Desk lưu cho hội thoại này (Desk lưu từ lúc nick online)"}
                    </p>
                  ) : null}
                  <div ref={messagesEndRef} />
                </div>

                <div className="relative shrink-0 border-t border-[#e5e7eb] bg-white px-3 py-2.5">
                  {stickerOpen ? (
                    <div className="absolute bottom-full left-2 right-2 mb-2 overflow-hidden rounded-2xl border border-[#e5e7eb] bg-white shadow-xl">
                      <div className="flex items-center gap-2 border-b border-[#eef0f2] px-3 py-2">
                        <Search className="h-4 w-4 text-zinc-400" />
                        <input
                          value={stickerQuery}
                          onChange={(e) => setStickerQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void searchStickers(stickerQuery);
                            }
                          }}
                          placeholder="Tìm sticker (vd: hello, love)…"
                          className="flex-1 bg-transparent text-[13px] outline-none"
                        />
                        <button
                          type="button"
                          disabled={stickersLoading}
                          onClick={() => void searchStickers(stickerQuery)}
                          className="rounded-lg bg-[var(--zd-blue-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--zd-blue)]"
                        >
                          {stickersLoading ? "…" : "Tìm"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setStickerOpen(false)}
                          className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[#f0f2f5]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid max-h-[220px] grid-cols-4 gap-2 overflow-y-auto p-3 sm:grid-cols-6">
                        {stickers.map((s) => (
                          <button
                            key={`${s.cateId}-${s.id}`}
                            type="button"
                            disabled={busy}
                            title={s.text || String(s.id)}
                            onClick={() => void sendSticker(s)}
                            className="grid place-items-center rounded-xl p-1 hover:bg-[var(--zd-blue-soft)] disabled:opacity-50"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={s.thumbUrl}
                              alt={s.text || "sticker"}
                              className="h-14 w-14 object-contain"
                              referrerPolicy="no-referrer"
                              loading="lazy"
                            />
                          </button>
                        ))}
                        {!stickersLoading && stickers.length === 0 ? (
                          <p className="col-span-full py-6 text-center text-[12px] text-zinc-400">
                            Nhập từ khóa rồi bấm Tìm
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  {pendingAttaches.length > 0 ? (
                    <div className="mb-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] p-2">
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
                  <div className="flex items-end gap-1.5">
                    <button
                      type="button"
                      className="mb-0.5 grid h-9 w-9 place-items-center rounded-lg text-zinc-500 hover:bg-[#f0f2f5]"
                      title="Đính kèm ảnh / video / file (nhiều)"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Paperclip className="h-5 w-5" />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.zip,.mp4,.mov,.webm"
                      onChange={(e) => {
                        addPendingFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className={`mb-0.5 grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f0f2f5] ${
                        stickerOpen
                          ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                          : "text-zinc-500"
                      }`}
                      title="Sticker"
                      onClick={() => {
                        const next = !stickerOpen;
                        setStickerOpen(next);
                        if (next && stickers.length === 0) {
                          void searchStickers(stickerQuery || "hello");
                        }
                      }}
                    >
                      <Smile className="h-5 w-5" />
                    </button>
                    <textarea
                      ref={composerRef}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      rows={1}
                      placeholder="Nhập @, tin nhắn tới…"
                      className="max-h-28 min-h-[40px] flex-1 resize-none rounded-2xl bg-[#ebecf0] px-3.5 py-2.5 text-[14px] text-[#081c36] outline-none placeholder:text-zinc-400 focus:bg-[#e4e6ea]"
                      onPaste={onComposerPaste}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void sendComposer();
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={
                        busy ||
                        (!text.trim() && pendingAttaches.length === 0)
                      }
                      onClick={() => void sendComposer()}
                      className="mb-0.5 grid h-9 w-9 place-items-center rounded-lg text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-40"
                      title="Gửi"
                    >
                      {busy ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <Send className="h-5 w-5" />
                      )}
                    </button>
                  </div>
                </div>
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
              conversationId={selectedConv.id}
              fallback={selectedConv}
              onClose={() => setInfoOpen(false)}
              onConversationPatch={patchConversation}
              onConversationRemoved={(removedId) => {
                setConversations((prev) =>
                  prev.filter((c) => c.id !== removedId),
                );
                setSelectedConvId((cur) => (cur === removedId ? null : cur));
                setMessages([]);
                setInfoOpen(false);
                setMemberCountByConv((prev) => {
                  const next = { ...prev };
                  delete next[removedId];
                  return next;
                });
              }}
              onOpenConversation={(row) => {
                setConversations((prev) => mergeConversations(prev, [row]));
                setSelectedConvId(row.id);
                setInfoOpen(false);
              }}
              onMeta={({ memberCount, memberAvatarSample: sample }) => {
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
                  patchConversation({
                    ...selectedConv,
                    memberAvatarSample: sample,
                  });
                }
              }}
            />
          ) : null}
        </>
      ) : (
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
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
              {accounts.map((a) => (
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
              {accounts.length === 0 ? (
                <li className="py-10 text-center text-[13px] text-zinc-400">
                  Chưa có nick — bấm Thêm nick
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
                  disabled={busy}
                  onClick={() => void startQr()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--zd-blue)] px-3 py-2.5 text-[13px] font-medium text-white disabled:opacity-60"
                >
                  <QrCode className="h-4 w-4" />
                  {busy ? "Đang tạo QR…" : qr ? "Lấy QR mới" : "QR đăng nhập"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void disconnect(false)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#ebecf0] px-3 py-2.5 text-[13px] font-medium text-[#081c36]"
                >
                  <Unplug className="h-4 w-4" />
                  Ngắt kết nối
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => void openGrants()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2.5 text-[13px] font-medium text-[#081c36] ring-1 ring-[#e5e7eb]"
                  >
                    <Users className="h-4 w-4" />
                    Phân quyền
                  </button>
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

      {grantsOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="max-h-[80vh] w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#081c36]">
                <Settings2 className="h-4 w-4" />
                Phân quyền nick
              </div>
              <button
                type="button"
                className="text-sm text-zinc-500"
                onClick={() => setGrantsOpen(false)}
              >
                Đóng
              </button>
            </div>
            <ul className="max-h-[50vh] overflow-y-auto p-3">
              {grantUsers.map((u) => {
                const checked = selectedGrantIds.has(u.id);
                return (
                  <li key={u.id} className="mb-1">
                    <label className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-2 hover:bg-[#f5f6f8]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedGrantIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(u.id)) next.delete(u.id);
                            else next.add(u.id);
                            return next;
                          });
                        }}
                      />
                      <span className="text-sm">
                        <span className="font-medium">
                          {u.fullName || u.username}
                        </span>
                        <span className="text-zinc-500">
                          {" "}
                          · {u.username} · {u.role}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-[#e5e7eb] p-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveGrants()}
                className="w-full rounded-full bg-[var(--zd-blue)] py-2.5 text-sm font-medium text-white"
              >
                Lưu phân quyền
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
  );
}
