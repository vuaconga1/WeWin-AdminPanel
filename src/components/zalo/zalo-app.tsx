"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ChevronLeft,
  Filter,
  Image as ImageIcon,
  Info,
  LayoutList,
  Link2,
  Loader2,
  MessageCircle,
  PanelRight,
  Paperclip,
  Radio,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings2,
  Smile,
  UserRound,
  WifiOff,
  X,
} from "lucide-react";
import { consultationNotice } from "@/lib/zalo/consultation";
import { MultiSend } from "./multi-send";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { ZaloConnectDialog } from "@/components/zalo/zalo-connect-dialog";
import { ZaloOaInfoPanel } from "@/components/zalo/zalo-oa-info-panel";
import { ZaloOaMessageBody } from "@/components/zalo/zalo-oa-message-body";
import { ZaloOaStickerPanel } from "@/components/zalo/zalo-oa-sticker-panel";
import { ZaloOaTemplateForms } from "@/components/zalo/zalo-oa-template-forms";
import {
  useZaloSocket,
  type ZaloSocketStatus,
} from "@/hooks/use-zalo-socket";
import {
  ZALO_OA_ACCOUNTS,
  type ZaloConversation,
  type ZaloMessage,
  type ZaloOaAccount,
} from "@/lib/zalo/mock-data";
import type {
  ZaloConversationListItemDto,
  ZaloMessageNewPayload,
  ZaloMessageUpdatedPayload,
  ZaloProfileUpdatedPayload,
} from "@/lib/zalo/realtime-events";
import type {
  OaAccountInfoDto,
  OaConversationInfoDto,
} from "@/lib/zalo/oa-info-types";
import { OA_REACT_ICONS, OA_REACT_LABEL } from "@/lib/zalo/reactions";
import type { ZaloPublicConfig } from "@/lib/zalo/types";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import { ZaloDaySeparator } from "@/components/zalo/zalo-day-separator";
import { formatZaloDayLabel, zaloCalendarDayKey } from "@/lib/zalo/day-label";

type MobilePane = "inbox" | "thread";
type Props = {
  zalo: ZaloPublicConfig;
  isAdmin?: boolean;
  canSend: boolean;
  /** Hub tab is on screen. Hidden keep-alive panels pause backup polls. */
  active?: boolean;
};
type ListRow = ZaloConversationListItemDto;

const BACKUP_POLL_MS = 10_000;
const LIVE_RECONCILE_MS = 60_000;
const WAKE_DEBOUNCE_MS = 1_000;
const IMAGE_MAX_BYTES = 1_048_576;
const GIF_MAX_BYTES = 5_242_880;
const FILE_MAX_BYTES = 5_242_880;
const FILE_EXT = new Set(["pdf", "doc", "docx", "csv"]);

function formatVnTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatListTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString("vi-VN", {
      timeZone: "Asia/Bangkok",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
  });
}

function RealtimeChip({ status }: { status: ZaloSocketStatus }) {
  if (status === "live") {
    return (
      <span
        title="Socket.IO live — webhook fan-out"
        className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800"
      >
        <Radio className="h-3 w-3" aria-hidden />
        Live
      </span>
    );
  }
  if (status === "connecting") {
    return (
      <span
        title="Đang kết nối Socket.IO"
        className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800"
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
        …
      </span>
    );
  }
  return (
    <span
      title="Realtime offline — inbox vẫn cập nhật qua poll 10s khi tab hiện"
      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
    >
      <WifiOff className="h-3 w-3" aria-hidden />
      Poll
    </span>
  );
}

function upsertListRow(prev: ListRow[], row: ListRow): ListRow[] {
  const without = prev.filter((r) => r.id !== row.id);
  return [row, ...without].sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

function listToConversation(
  row: ListRow,
  messages: ZaloMessage[] = [],
): ZaloConversation {
  return {
    id: row.id,
    oaId: row.oaId,
    userId: row.userId,
    customerName: row.customerName,
    avatarUrl: row.avatarUrl,
    preview: row.preview,
    updatedAt: row.updatedAt,
    unread: row.unread,
    tags: [],
    messages,
  };
}

function isImageFile(file: File) {
  const t = (file.type || "").toLowerCase();
  return t === "image/jpeg" || t === "image/jpg" || t === "image/png";
}

function isGifFile(file: File) {
  const t = (file.type || "").toLowerCase();
  return t === "image/gif" || file.name.toLowerCase().endsWith(".gif");
}

function isOaDocFile(file: File) {
  const ext = file.name.toLowerCase().split(".").pop() || "";
  return FILE_EXT.has(ext);
}

function sendErrorText(code: string | null): string | null {
  if (!code) return null;
  if (code === "ZALO_NOT_AUTHORIZED") return "OA chưa cấp quyền hoặc token hết hạn.";
  if (code === "IMAGE_TOO_LARGE") return "Ảnh vượt quá 1MB (giới hạn OA).";
  if (code === "GIF_TOO_LARGE") return "GIF vượt quá 5MB (giới hạn OA).";
  if (code === "FILE_TOO_LARGE") return "File vượt quá 5MB (giới hạn OA).";
  if (code === "INVALID_IMAGE_TYPE") return "Chỉ hỗ trợ JPG/PNG/GIF.";
  if (code === "INVALID_FILE_TYPE") return "Chỉ hỗ trợ PDF, DOC, DOCX, CSV.";
  if (code === "CS_WINDOW_CLOSED") {
    return "Zalo đã đóng cửa sổ tư vấn. Bạn có thể dùng mẫu ZBS đã duyệt.";
  }
  if (code === "PHONE_REQUIRED") return "Hồ sơ chưa có số điện thoại để gửi ZNS.";
  return `Gửi thất bại: ${code}`;
}

export function ZaloApp({ zalo, isAdmin = false, canSend, active = true }: Props) {
  const accounts = useMemo<ZaloOaAccount[]>(
    () =>
      ZALO_OA_ACCOUNTS.map((oa) => ({
        ...oa,
        externalOaId: zalo.oaId || oa.externalOaId,
        connected: zalo.authorized,
        oaName: zalo.oaId ? `${oa.oaName} · OA ${zalo.oaId}` : oa.oaName,
        unread: 0,
      })),
    [zalo.oaId, zalo.authorized],
  );
  const activeOa = accounts[0];

  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [list, setList] = useState<ListRow[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [historySyncing, setHistorySyncing] = useState(false);
  const [historySyncAt, setHistorySyncAt] = useState<string | null>(null);
  const [historySyncError, setHistorySyncError] = useState<string | null>(null);
  const [historySyncPhase, setHistorySyncPhase] = useState<
    "idle" | "recent" | "conversations" | "followers"
  >("idle");
  const [historySyncProgress, setHistorySyncProgress] = useState<{
    processed: number;
    total: number;
  } | null>(null);
  const [historyCounts, setHistoryCounts] = useState<{
    conversations: number;
    messages: number;
  } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<ZaloMessage[]>([]);
  const [threadHasMore, setThreadHasMore] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [pendingMedia, setPendingMedia] = useState<{
    file: File;
    url: string | null;
    kind: "image" | "gif" | "file";
  } | null>(null);
  const [quoteMsg, setQuoteMsg] = useState<ZaloMessage | null>(null);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [reactFor, setReactFor] = useState<string | null>(null);
  const [templateMode, setTemplateMode] = useState<
    "request_user_info" | "list" | "zbs" | "zns" | null
  >(null);
  const [convInfo, setConvInfo] = useState<OaConversationInfoDto | null>(null);
  const [oaAccount, setOaAccount] = useState<OaAccountInfoDto | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("inbox");
  const [infoPref, setInfoPref] = useState<boolean | null>(null);
  const [infoWide, setInfoWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1050px)");
    const apply = () => setInfoWide(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const infoOpen = infoPref ?? infoWide;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [profileRefreshing, setProfileRefreshing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const listInFlight = useRef<Promise<void> | null>(null);
  const lastCatchUp = useRef(0);
  const hubActiveRef = useRef(active);
  hubActiveRef.current = active;
  const hubWasActive = useRef(active);
  const queryRef = useRef(query);
  queryRef.current = query;
  const queryReady = useRef(false);

  const clearPendingMedia = useCallback(() => {
    setPendingMedia((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const setMediaFile = useCallback(
    (file: File | null) => {
      clearPendingMedia();
      if (!file) return;
      if (isGifFile(file)) {
        if (file.size > GIF_MAX_BYTES) {
          setSendError("GIF_TOO_LARGE");
          return;
        }
        setSendError(null);
        setPendingMedia({ file, url: URL.createObjectURL(file), kind: "gif" });
        return;
      }
      if (isImageFile(file)) {
        if (file.size > IMAGE_MAX_BYTES) {
          setSendError("IMAGE_TOO_LARGE");
          return;
        }
        setSendError(null);
        setPendingMedia({ file, url: URL.createObjectURL(file), kind: "image" });
        return;
      }
      if (isOaDocFile(file)) {
        if (file.size > FILE_MAX_BYTES) {
          setSendError("FILE_TOO_LARGE");
          return;
        }
        setSendError(null);
        setPendingMedia({ file, url: null, kind: "file" });
        return;
      }
      setSendError(file.type.startsWith("image/") ? "INVALID_IMAGE_TYPE" : "INVALID_FILE_TYPE");
    },
    [clearPendingMedia],
  );

  const fetchList = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setListLoading(true);
    try {
      const qs = new URLSearchParams({ take: "100" });
      const q = queryRef.current.trim();
      if (q) qs.set("q", q);
      const res = await fetch(`/api/zalo/conversations?${qs}`, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 401) {
        window.location.href = "/login?reason=session";
        return;
      }
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        conversations?: ListRow[];
        sync?: {
          running?: boolean;
          phase?: "idle" | "recent" | "conversations" | "followers";
          processedUsers?: number;
          totalUsers?: number;
          lastHistorySyncAt?: string | null;
          lastError?: string | null;
          conversationCount?: number;
          messageCount?: number;
        };
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !Array.isArray(json.conversations)) {
        if (!opts?.silent) setListError(json?.code || "LOAD_FAILED");
        return;
      }
      setListError(null);
      setList(json.conversations);
      setHistorySyncing(Boolean(json.sync?.running));
      setHistorySyncAt(json.sync?.lastHistorySyncAt || null);
      setHistorySyncError(json.sync?.lastError || null);
      setHistorySyncPhase(json.sync?.running ? json.sync.phase || "recent" : "idle");
      setHistorySyncProgress(
        json.sync?.running && typeof json.sync.totalUsers === "number"
          ? {
              processed: json.sync.processedUsers ?? 0,
              total: json.sync.totalUsers,
            }
          : null,
      );
      if (
        typeof json.sync?.conversationCount === "number" &&
        typeof json.sync?.messageCount === "number"
      ) {
        setHistoryCounts({
          conversations: json.sync.conversationCount,
          messages: json.sync.messageCount,
        });
      }
    } catch (err) {
      // Silent backup poll must not wipe the inbox or flash errors.
      if (opts?.silent) return;
      if (err instanceof DOMException && err.name === "TimeoutError") {
        setListError("NETWORK_TIMEOUT");
        return;
      }
      setListError("NETWORK_ERROR");
    } finally {
      if (!opts?.silent) setListLoading(false);
    }
  }, []);

  const loadList = useCallback((opts?: { silent?: boolean }) => {
    const request = fetchList(opts).finally(() => {
      if (listInFlight.current === request) listInFlight.current = null;
    });
    listInFlight.current = request;
    return request;
  }, [fetchList]);

  const loadThread = useCallback(
    async (
      id: string,
      opts?: { silent?: boolean; markRead?: boolean; before?: string },
    ) => {
      const loadingOlder = Boolean(opts?.before);
      if (loadingOlder) setLoadingOlder(true);
      else if (!opts?.silent) setThreadLoading(true);
      try {
        const qs = new URLSearchParams();
        if (opts?.before) qs.set("before", opts.before);
        qs.set("take", "80");
        const res = await fetch(
          `/api/zalo/conversations/${encodeURIComponent(id)}?${qs}`,
          { cache: "no-store", credentials: "same-origin" },
        );
        if (res.status === 401) {
          window.location.href = "/login?reason=session";
          return;
        }
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          conversation?: ListRow & {
            messages?: ZaloMessage[];
            hasMore?: boolean;
            updatedAt?: string;
          };
        } | null;
        if (!res.ok || !json?.ok || !json.conversation) {
          if (!opts?.silent && !loadingOlder) setThreadMessages([]);
          return;
        }
        const conv = json.conversation;
        if (loadingOlder) {
          setThreadMessages((prev) => {
            const ids = new Set(prev.map((m) => m.id));
            const older = (conv.messages || []).filter((m) => !ids.has(m.id));
            return [...older, ...prev];
          });
        } else {
          setThreadMessages(conv.messages || []);
        }
        setThreadHasMore(Boolean(conv.hasMore));
        setList((prev) =>
          prev.map((row) =>
            row.id === id
              ? {
                  ...row,
                  customerName: conv.customerName || row.customerName,
                  avatarUrl: conv.avatarUrl ?? row.avatarUrl,
                  preview: conv.preview || row.preview,
                  updatedAt: conv.updatedAt || row.updatedAt,
                  unread: opts?.markRead === false ? row.unread : 0,
                }
              : row,
          ),
        );
        if (opts?.markRead !== false && !loadingOlder) {
          void fetch(`/api/zalo/conversations/${encodeURIComponent(id)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_read" }),
          });
        }
      } finally {
        if (loadingOlder) setLoadingOlder(false);
        else if (!opts?.silent) setThreadLoading(false);
      }
    },
    [],
  );

  const onConversationUpsert = useCallback((row: ZaloConversationListItemDto) => {
    setList((prev) => upsertListRow(prev, row));
  }, []);

  const onMessageNew = useCallback(
    (payload: ZaloMessageNewPayload) => {
      const open = payload.conversationId === selectedId;
      setList((prev) =>
        upsertListRow(prev, {
          ...payload.conversation,
          unread: open ? 0 : payload.conversation.unread,
        }),
      );
      if (open) {
        setThreadMessages((prev) => {
          if (prev.some((m) => m.id === payload.message.id)) return prev;
          return [...prev, payload.message as ZaloMessage];
        });
        void fetch(
          `/api/zalo/conversations/${encodeURIComponent(payload.conversationId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_read" }),
          },
        );
      }
    },
    [selectedId],
  );

  const onProfileUpdated = useCallback((payload: ZaloProfileUpdatedPayload) => {
    setList((prev) =>
      prev.map((row) =>
        row.id === payload.conversationId
          ? {
              ...row,
              customerName: payload.customerName,
              avatarUrl: payload.avatarUrl,
            }
          : row,
      ),
    );
  }, []);

  const onMessageUpdated = useCallback(
    (payload: ZaloMessageUpdatedPayload) => {
      if (payload.conversationId !== selectedId) return;
      setThreadMessages((prev) =>
        prev.map((msg) =>
          msg.id === payload.message.id ? (payload.message as ZaloMessage) : msg,
        ),
      );
    },
    [selectedId],
  );

  const socketStatus = useZaloSocket(selectedId, {
    onConversationUpsert,
    onMessageNew,
    onMessageUpdated,
    onProfileUpdated,
  });

  const loadConvInfo = useCallback(async (id: string, refresh = false) => {
    try {
      const qs = refresh ? "?refresh=1" : "";
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(id)}/info${qs}`,
        { cache: "no-store", credentials: "same-origin" },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        info?: OaConversationInfoDto;
      } | null;
      if (res.ok && json?.ok && json.info) setConvInfo(json.info);
    } catch {
      /* keep last info */
    }
  }, []);

  const startHistorySync = useCallback(async (mode: "recent" | "full") => {
    if (mode === "full") setHistorySyncing(true);
    setHistorySyncError(null);
    try {
      const res = await fetch("/api/zalo/history-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 401) {
        window.location.href = "/login?reason=session";
        return;
      }
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sync?: {
          running?: boolean;
          phase?: "idle" | "recent" | "conversations" | "followers";
          processedUsers?: number;
          totalUsers?: number;
          lastHistorySyncAt?: string | null;
          lastError?: string | null;
        };
      } | null;
      if (!res.ok || !json?.ok) {
        setHistorySyncing(false);
        setHistorySyncError(json?.sync?.lastError || "SYNC_FAILED");
        return;
      }
      setHistorySyncing(Boolean(json.sync?.running));
      setHistorySyncAt(json.sync?.lastHistorySyncAt || null);
      setHistorySyncError(json.sync?.lastError || null);
      setHistorySyncPhase(json.sync?.running ? json.sync.phase || "recent" : "idle");
      setHistorySyncProgress(
        json.sync?.running && typeof json.sync.totalUsers === "number"
          ? {
              processed: json.sync.processedUsers ?? 0,
              total: json.sync.totalUsers,
            }
          : null,
      );
    } catch {
      if (mode === "full") {
        setHistorySyncing(false);
        setHistorySyncError("SYNC_FAILED");
      }
    }
  }, []);

  useEffect(() => {
    if (!queryReady.current) {
      queryReady.current = true;
      return;
    }
    const t = window.setTimeout(() => {
      void loadList({ silent: true });
    }, 250);
    return () => window.clearTimeout(t);
  }, [query, loadList]);

  useEffect(() => {
    lastCatchUp.current = Date.now();
    void loadList();
    void startHistorySync("recent");
    void fetch("/api/zalo/oa-info", { cache: "no-store", credentials: "same-origin" })
      .then((res) => res.json())
      .then((json: OaAccountInfoDto & { ok?: boolean }) => {
        if (json?.ok) setOaAccount(json);
      })
      .catch(() => undefined);
  }, [loadList, startHistorySync]);

  useEffect(() => {
    const tick = () => {
      if (!hubActiveRef.current || document.visibilityState === "hidden") return;
      const now = Date.now();
      const minimum = historySyncing
        ? BACKUP_POLL_MS
        : socketStatus === "live"
          ? LIVE_RECONCILE_MS
          : BACKUP_POLL_MS;
      if (now - lastCatchUp.current < minimum - WAKE_DEBOUNCE_MS) return;
      lastCatchUp.current = now;
      void loadList({ silent: true });
      if (selectedId) {
        void loadThread(selectedId, { silent: true, markRead: false });
      }
    };
    const t = window.setInterval(tick, BACKUP_POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    // Faster catch-up when Socket.IO drops: poll on focus + when tab becomes visible.
    const onFocus = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
    };
  }, [historySyncing, loadList, loadThread, selectedId, socketStatus]);

  useEffect(() => {
    const becameActive = active && !hubWasActive.current;
    hubWasActive.current = active;
    if (!becameActive) return;
    lastCatchUp.current = Date.now();
    void loadList({ silent: true });
    if (selectedId) {
      void loadThread(selectedId, { silent: true, markRead: false });
    }
  }, [active, loadList, loadThread, selectedId]);

  useEffect(() => {
    clearPendingMedia();
    setSendError(null);
    setQuoteMsg(null);
    setStickerOpen(false);
    setReactFor(null);
    setTemplateMode(null);
    setConvInfo(null);
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current = [];
    if (!window.matchMedia("(min-width: 1050px)").matches) setInfoPref(false);
    if (!selectedId) {
      setThreadMessages([]);
      setThreadHasMore(false);
      return;
    }
    void loadThread(selectedId);
    void loadConvInfo(selectedId);
  }, [selectedId, loadThread, loadConvInfo, clearPendingMedia]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [threadMessages.length, selectedId]);

  const conversations = useMemo(() => {
    return list.filter((c) => {
      if (unreadOnly && c.unread <= 0) return false;
      return true;
    });
  }, [list, unreadOnly]);

  const selected: ZaloConversation | null = useMemo(() => {
    const row = list.find((c) => c.id === selectedId);
    if (!row) return null;
    return listToConversation(row, threadMessages);
  }, [list, selectedId, threadMessages]);

  const unreadTotal = useMemo(
    () => list.reduce((n, c) => n + c.unread, 0),
    [list],
  );

  const previousUnread = useRef<number | null>(null);
  useEffect(() => {
    const before = previousUnread.current;
    previousUnread.current = unreadTotal;
    if (before !== null && unreadTotal < before) refreshSidebarNotices();
  }, [unreadTotal]);

  const csNotice = consultationNotice(convInfo?.id === selectedId
    ? convInfo?.lastInboundAt : list.find(row => row.id === selectedId)?.lastInboundAt);
  const canReply = canSend && zalo.authorized && Boolean(selectedId);
  const recentStickers = useMemo(() => {
    const seen = new Set<string>();
    const rows: { id: string; url: string }[] = [];
    for (const msg of [...threadMessages].reverse()) {
      if (msg.mediaType !== "sticker" || !msg.mediaUrl) continue;
      const id =
        msg.payload && typeof msg.payload.stickerId === "string"
          ? msg.payload.stickerId
          : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, url: msg.mediaUrl });
      if (rows.length >= 12) break;
    }
    return rows;
  }, [threadMessages]);

  async function refreshProfile() {
    if (!selectedId) return;
    setProfileRefreshing(true);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(selectedId)}?refreshProfile=1&take=80`,
        { cache: "no-store", credentials: "same-origin" },
      );
      void loadConvInfo(selectedId, true);
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        conversation?: ListRow & { messages?: ZaloMessage[]; hasMore?: boolean };
      } | null;
      if (res.ok && json?.ok && json.conversation) {
        const conv = json.conversation;
        setList((prev) =>
          prev.map((row) =>
            row.id === selectedId
              ? {
                  ...row,
                  customerName: conv.customerName || row.customerName,
                  avatarUrl: conv.avatarUrl ?? row.avatarUrl,
                }
              : row,
          ),
        );
      }
    } finally {
      setProfileRefreshing(false);
    }
  }

  async function sendText(text: string) {
    if (!selectedId || !canReply || sending) return;
    const conversationId = selectedId;
    const optimisticId = `local_${Date.now()}`;
    const optimisticAt = new Date().toISOString();
    const optimisticMsg: ZaloMessage = {
      id: optimisticId,
      role: "agent",
      text,
      at: optimisticAt,
    };

    setDraft("");
    setSendError(null);
    setSending(true);
    setThreadMessages((prev) => [...prev, optimisticMsg]);
    setList((prev) => {
      const current = prev.find((r) => r.id === conversationId);
      if (!current) return prev;
      return upsertListRow(prev, {
        ...current,
        preview: text.slice(0, 500),
        updatedAt: optimisticAt,
        unread: 0,
      });
    });

    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(conversationId)}/reply`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            ...(quoteMsg?.zaloMsgId || quoteMsg?.id
              ? { quoteMessageId: quoteMsg.zaloMsgId || quoteMsg.id }
              : {}),
          }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ZaloMessage;
        conversation?: ListRow;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.message) {
        setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        setDraft(text);
        setSendError(json?.code || "SEND_FAILED");
        return;
      }
      setThreadMessages((prev) => {
        const withoutOptimistic = prev.filter((m) => m.id !== optimisticId);
        if (withoutOptimistic.some((m) => m.id === json.message!.id)) {
          return withoutOptimistic;
        }
        return [...withoutOptimistic, json.message!];
      });
      if (json.conversation) {
        setList((prev) => upsertListRow(prev, json.conversation!));
      }
      setQuoteMsg(null);
    } catch {
      setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(text);
      setSendError("NETWORK_ERROR");
    } finally {
      setSending(false);
    }
  }

  async function sendMedia(file: File, caption: string, kind: "image" | "gif" | "file") {
    if (!selectedId || !canReply || sending) return;
    const conversationId = selectedId;
    const optimisticId = `local_img_${Date.now()}`;
    const optimisticAt = new Date().toISOString();
    const localUrl = URL.createObjectURL(file);
    const optimisticMsg: ZaloMessage = {
      id: optimisticId,
      role: "agent",
      text: caption || (kind === "file" ? `[File] ${file.name}` : kind === "gif" ? "[GIF]" : "[Ảnh]"),
      at: optimisticAt,
      mediaType: kind,
      mediaUrl: kind === "file" ? null : localUrl,
      mediaName: kind === "file" ? file.name : null,
      mediaSize: file.size,
    };

    clearPendingMedia();
    setDraft("");
    setSendError(null);
    setSending(true);
    setThreadMessages((prev) => [...prev, optimisticMsg]);
    setList((prev) => {
      const current = prev.find((r) => r.id === conversationId);
      if (!current) return prev;
      return upsertListRow(prev, {
        ...current,
        preview: (caption || optimisticMsg.text).slice(0, 500),
        updatedAt: optimisticAt,
        unread: 0,
      });
    });

    try {
      const body = new FormData();
      body.append("file", file);
      if (caption) body.append("caption", caption);
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(conversationId)}/send-media`,
        { method: "POST", body, credentials: "same-origin" },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ZaloMessage;
        conversation?: ListRow;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.message) {
        URL.revokeObjectURL(localUrl);
        setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        setDraft(caption);
        setSendError(json?.code || "SEND_FAILED");
        return;
      }
      const saved = { ...json.message };
      if (!saved.mediaUrl && kind !== "file") {
        saved.mediaUrl = localUrl;
        blobUrlsRef.current.push(localUrl);
      } else {
        URL.revokeObjectURL(localUrl);
      }
      setThreadMessages((prev) => {
        const withoutOptimistic = prev.filter((m) => m.id !== optimisticId);
        if (withoutOptimistic.some((m) => m.id === saved.id)) {
          return withoutOptimistic;
        }
        return [...withoutOptimistic, saved];
      });
      if (json.conversation) {
        setList((prev) => upsertListRow(prev, json.conversation!));
      }
    } catch {
      URL.revokeObjectURL(localUrl);
      setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(caption);
      setSendError("NETWORK_ERROR");
    } finally {
      setSending(false);
    }
  }

  async function sendSticker(stickerId: string) {
    if (!selectedId || !canReply || sending) return;
    setStickerOpen(false);
    setSendError(null);
    setSending(true);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(selectedId)}/send-sticker`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ stickerId }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ZaloMessage;
        conversation?: ListRow;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.message) {
        setSendError(json?.code || "SEND_FAILED");
        return;
      }
      setThreadMessages((prev) =>
        prev.some((m) => m.id === json.message!.id) ? prev : [...prev, json.message!],
      );
      if (json.conversation) setList((prev) => upsertListRow(prev, json.conversation!));
    } catch {
      setSendError("NETWORK_ERROR");
    } finally {
      setSending(false);
    }
  }

  async function sendReaction(messageId: string, icon: string) {
    if (!selectedId || !canReply || sending) return;
    setReactFor(null);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(selectedId)}/react`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ messageId, icon }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ZaloMessage;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.message) {
        setSendError(json?.code || "SEND_FAILED");
        return;
      }
      setThreadMessages((prev) =>
        prev.map((msg) => (msg.id === json.message!.id ? json.message! : msg)),
      );
    } catch {
      setSendError("NETWORK_ERROR");
    }
  }

  async function onSend(e?: FormEvent) {
    e?.preventDefault();
    if (!canReply || sending) return;
    const text = draft.trim();
    if (pendingMedia) {
      await sendMedia(pendingMedia.file, text, pendingMedia.kind);
      return;
    }
    if (!text) return;
    await sendText(text);
  }

  function onComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void onSend();
    }
  }

  function onPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          setMediaFile(file);
          return;
        }
      }
    }
  }

  function onDragEnter(e: DragEvent) {
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  }
  function onDragLeave(e: DragEvent) {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  }
  function onDragOver(e: DragEvent) {
    e.preventDefault();
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) setMediaFile(file);
  }

  const sendErrorLabel = sendErrorText(sendError);

  return (
    <div
      className="@container relative flex h-full max-h-full min-h-0 overflow-hidden bg-white"
      style={
        {
          "--zd-blue": "#0068ff",
          "--zd-blue-soft": "#e8f3ff",
          "--zd-blue-bubble": "#dbebff",
          "--zd-rail": "#001a33",
          "--zd-chat-bg": "#eef0f1",
        } as CSSProperties
      }
    >
      <aside className={`relative z-10 h-full min-h-0 w-14 shrink-0 flex-col items-center overflow-y-auto bg-[var(--zd-rail)] py-3 text-white ${mobilePane === "thread" ? "hidden @min-[680px]:flex" : "flex"}`}>
        <div className="mb-5 grid h-10 w-10 place-items-center rounded-full bg-[var(--zd-blue)] text-sm font-bold tracking-tight shadow-sm">
          OA
        </div>
        <nav className="flex flex-1 flex-col items-center gap-1">
          <button
            type="button"
            title="Tin nhắn"
            className="grid h-11 w-11 place-items-center rounded-xl bg-white/25"
          >
            <MessageCircle className="h-5 w-5" aria-hidden />
          </button>
          {isAdmin ? (
            <button
              type="button"
              title="Cài đặt OA"
              onClick={() => setSettingsOpen(true)}
              className={`grid h-11 w-11 place-items-center rounded-xl transition ${
                settingsOpen ? "bg-white/25" : "hover:bg-white/15"
              }`}
            >
              <Settings2 className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </nav>
        <div className="mt-auto px-1">
          <RealtimeChip status={socketStatus} />
        </div>
      </aside>

      <section
        className={`h-full min-h-0 w-[calc(100%-56px)] shrink-0 flex-col overflow-hidden border-r border-[#e5e7eb] bg-white @min-[680px]:w-[clamp(248px,29%,340px)] ${
          mobilePane === "thread" ? "hidden @min-[680px]:flex" : "flex"
        }`}
      >
        <div className="border-b border-[#eef0f2] px-3 pb-3 pt-3">
          <div className="mb-3 flex items-center justify-between px-1">
            <h1 className="text-[17px] font-semibold text-[#081c36]">Zalo OA</h1>
            <div className="flex items-center gap-1">
              {canSend && <MultiSend key={zalo.oaId} channel="oa" accountId={zalo.oaId}
                name={String(oaAccount?.oa?.name || "Zalo OA")} disabled={!zalo.authorized} />}
              <button
                type="button"
                title="Đồng bộ tin cũ"
                disabled={historySyncing}
                onClick={() => void startHistorySync("full")}
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-4 w-4 ${historySyncing ? "animate-spin" : ""}`}
                  aria-hidden
                />
              </button>
              <button
                type="button"
                aria-pressed={unreadOnly}
                title="Chỉ chưa đọc"
                onClick={() => setUnreadOnly((v) => !v)}
                className={`grid h-8 w-8 place-items-center rounded-lg ${
                  unreadOnly
                    ? "bg-[var(--zd-blue)] text-white"
                    : "text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)]"
                }`}
              >
                <Filter className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
          <label className="flex items-center gap-2 rounded-full bg-[#ebecf0] px-3 py-2 text-sm text-zinc-500">
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm kiếm"
              className="w-full bg-transparent text-[13px] text-[#081c36] outline-none placeholder:text-zinc-400"
            />
          </label>
          <p className="mt-2 truncate px-1 text-[11px] text-zinc-400">
            {activeOa.oaName}
            {zalo.authorized ? (
              <span className="text-emerald-600"> · online</span>
            ) : (
              <span className="text-amber-600"> · chờ ủy quyền</span>
            )}
            {socketStatus !== "live" && zalo.authorized ? (
              <span className="text-amber-700"> · poll 10s</span>
            ) : null}
            {listLoading ? " · đang tải…" : ""}
          </p>
          <p className="mt-1 px-1 text-[11px] text-zinc-500">
            {historySyncing
              ? historySyncPhase === "followers" && historySyncProgress?.total
                ? `Đã kéo tin gần đây · đang quét người theo dõi ${historySyncProgress.processed}/${historySyncProgress.total}`
                : historySyncPhase === "conversations" && historySyncProgress?.total
                  ? `Đang đồng bộ hội thoại ${historySyncProgress.processed}/${historySyncProgress.total}`
                  : "Đang đồng bộ tin mới từ Zalo API…"
              : historySyncAt
                ? `Đã đồng bộ ${formatVnTime(historySyncAt)}`
                : "Chưa đồng bộ tin cũ"}
            {historyCounts
              ? ` · ${historyCounts.conversations} hội thoại · ${historyCounts.messages} tin`
              : ""}
          </p>
          {historySyncError ? (
            <p className="mt-1 px-1 text-[11px] text-amber-800">
              {historySyncError === "ZALO_NOT_AUTHORIZED" ? "Cần cấp quyền OA để đồng bộ tin cũ." : "Đồng bộ tin cũ chưa xong: " + historySyncError}
            </p>
          ) : null}
          {socketStatus === "offline" && zalo.authorized ? (
            <p className="mt-1 px-1 text-[11px] text-amber-800">
              Realtime chưa gắn — inbox vẫn cập nhật qua poll (cần{" "}
              <code className="text-[10px]">node server.mjs</code>).
            </p>
          ) : null}
        </div>

        {listError ? (
          <div className="mx-3 mt-2 rounded-lg bg-rose-50 px-2.5 py-2 text-[12px] text-rose-700">
            {listError}
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => setListError(null)}
            >
              Ẩn
            </button>
          </div>
        ) : null}

        <ul className="min-h-0 flex-1 overflow-y-auto">
          {list.length === 0 && !listLoading ? (
            <li className="px-4 py-12 text-center">
              <MessageCircle
                className="mx-auto h-10 w-10 text-zinc-300"
                aria-hidden
              />
              <p className="mt-3 text-sm font-semibold text-zinc-700">
                OA chưa có hội thoại
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Khi follower nhắn tin, hội thoại sẽ hiện ở đây.
              </p>
              {isAdmin && !zalo.authorized ? (
                <button
                  type="button"
                  onClick={() => setConnectOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--zd-blue)] px-3 py-2 text-xs font-semibold text-white"
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden />
                  Kết nối OA
                </button>
              ) : null}
            </li>
          ) : (
            conversations.map((c) => {
              const active = c.id === selectedId;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(c.id);
                      setMobilePane("thread");
                    }}
                    className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition ${
                      active
                        ? "bg-[var(--zd-blue-soft)]"
                        : "hover:bg-[#f5f6f8]"
                    }`}
                  >
                    <ZaloAvatar
                      name={c.customerName}
                      avatarUrl={c.avatarUrl}
                      sizeClass="h-12 w-12"
                      textClass="text-sm"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span
                          className={`truncate text-[14px] ${
                            c.unread > 0
                              ? "font-bold text-[#081c36]"
                              : "font-semibold text-[#081c36]"
                          }`}
                        >
                          {c.customerName}
                        </span>
                        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-zinc-400">
                          {formatListTime(c.updatedAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span
                          className={`line-clamp-1 min-w-0 flex-1 text-[12px] ${
                            c.unread > 0
                              ? "font-medium text-zinc-700"
                              : "text-zinc-500"
                          }`}
                        >
                          {c.preview}
                        </span>
                        {c.unread > 0 ? (
                          <span className="shrink-0 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-5 text-white">
                            {c.unread > 99 ? "99+" : c.unread}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </section>

      <section
        className={`relative h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
          mobilePane === "inbox" ? "hidden @min-[680px]:flex" : "flex"
        }`}
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {selected ? (
          <>
            <header className="flex items-center gap-3 border-b border-[#eef0f2] bg-white px-3 py-2.5">
              <button
                type="button"
                onClick={() => setMobilePane("inbox")}
                className="grid h-9 w-9 place-items-center rounded-lg text-zinc-600 hover:bg-[#f0f2f5] @min-[680px]:hidden"
                aria-label="Quay lại"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <ZaloAvatar
                name={selected.customerName}
                avatarUrl={selected.avatarUrl}
                sizeClass="h-10 w-10"
                textClass="text-sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-[#081c36]">
                  {selected.customerName}
                </p>
                <p className="truncate text-[11px] text-zinc-500">
                  OA · {selected.userId || "—"}
                </p>
              </div>
              <button
                type="button"
                title="Thông tin hội thoại"
                onClick={() => setInfoPref(!infoOpen)}
                className={`grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f0f2f5] ${
                  infoOpen
                    ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                    : "text-zinc-600"
                }`}
              >
                <PanelRight className="h-5 w-5" aria-hidden />
              </button>
            </header>

            <div className="relative min-h-0 flex-1 overflow-y-auto bg-[var(--zd-chat-bg)] px-4 py-3">
              {dragOver ? (
                <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-[var(--zd-blue)]/10 backdrop-blur-[1px]">
                  <p className="rounded-xl bg-white px-4 py-3 text-sm font-semibold text-[var(--zd-blue)] shadow-sm">
                    Thả ảnh JPG/PNG/GIF hoặc file PDF/DOC/CSV để gửi
                  </p>
                </div>
              ) : null}

              {threadHasMore ? (
                <div className="mb-3 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingOlder}
                    onClick={() => {
                      const oldest = threadMessages[0]?.at;
                      if (oldest && selectedId) {
                        void loadThread(selectedId, {
                          before: oldest,
                          markRead: false,
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--zd-blue)] shadow-sm hover:bg-[var(--zd-blue-soft)] disabled:opacity-60"
                  >
                    {loadingOlder ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    Xem tin cũ hơn
                  </button>
                </div>
              ) : null}

              {threadLoading && threadMessages.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-400">
                  Đang tải tin nhắn…
                </p>
              ) : null}

              {threadMessages.map((msg, index) => {
                const prev = threadMessages[index - 1];
                const dayKey = zaloCalendarDayKey(msg.at, "Asia/Bangkok");
                const prevKey = prev ? zaloCalendarDayKey(prev.at, "Asia/Bangkok") : "";
                const dayLabel =
                  dayKey && dayKey !== prevKey
                    ? formatZaloDayLabel(msg.at, new Date(), "Asia/Bangkok")
                    : "";
                if (msg.role === "system") {
                  return (
                    <Fragment key={msg.id}>
                      {dayLabel ? <ZaloDaySeparator label={dayLabel} /> : null}
                      <p className="my-2 text-center text-[11px] text-zinc-400">
                        {msg.text}
                      </p>
                    </Fragment>
                  );
                }
                const fromAgent = msg.role === "agent";
                return (
                  <Fragment key={msg.id}>
                  {dayLabel ? <ZaloDaySeparator label={dayLabel} /> : null}
                  <div
                    className={`mb-2 flex items-end gap-2 ${
                      fromAgent ? "justify-end" : "justify-start"
                    }`}
                  >
                    {!fromAgent ? (
                      <ZaloAvatar
                        name={selected.customerName}
                        avatarUrl={selected.avatarUrl}
                        sizeClass="h-7 w-7"
                        textClass="text-[9px]"
                      />
                    ) : null}
                    <div
                      className={`max-w-[min(100%,420px)] rounded-2xl px-3 py-2 text-[14px] shadow-sm ${
                        fromAgent
                          ? "rounded-br-md bg-[var(--zd-blue-bubble)] text-[#081c36]"
                          : "rounded-bl-md bg-white text-[#081c36]"
                      }`}
                    >
                      {fromAgent && msg.agentName ? (
                        <p className="mb-0.5 text-[10px] font-semibold text-[var(--zd-blue)]">
                          {msg.agentName}
                        </p>
                      ) : null}
                      <ZaloOaMessageBody msg={msg} />
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="text-[10px] tabular-nums text-zinc-400">
                          {formatVnTime(msg.at)}
                          {fromAgent && msg.seenAt
                            ? " · Đã xem"
                            : fromAgent && msg.deliveredAt
                              ? " · Đã nhận"
                              : ""}
                        </p>
                        {canReply && msg.zaloMsgId ? (
                          <span className="flex items-center gap-0.5">
                            <button
                              type="button"
                              title="Trả lời"
                              onClick={() => setQuoteMsg(msg)}
                              className="grid h-6 w-6 place-items-center rounded text-zinc-400 hover:bg-black/5"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Cảm xúc"
                              onClick={() =>
                                setReactFor((cur) => (cur === msg.id ? null : msg.id))
                              }
                              className="grid h-6 w-6 place-items-center rounded text-zinc-400 hover:bg-black/5"
                            >
                              <Smile className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        ) : null}
                      </div>
                      {reactFor === msg.id ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {OA_REACT_ICONS.map((icon) => (
                            <button
                              key={icon}
                              type="button"
                              onClick={() => void sendReaction(msg.id, icon)}
                              className="rounded-full bg-white px-1.5 py-0.5 text-[12px] shadow-sm"
                            >
                              {OA_REACT_LABEL[icon] || icon}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  </Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <footer className="border-t border-[#eef0f2] bg-white">
              {!zalo.authorized ? (
                <p className="flex items-center gap-1.5 px-3 pt-2 text-[11px] font-medium text-amber-800">
                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Cần ủy quyền OA để gửi tin.
                  {isAdmin && zalo.configured && <a className="underline" href={zalo.oauthStartPath}>Cấp quyền OA</a>}
                </p>
              ) : null}
              {sendErrorLabel ? (
                <p className="px-3 pt-2 text-[11px] font-medium text-rose-700">
                  {sendErrorLabel}
                </p>
              ) : null}
              {canReply && csNotice ? (
                <p className="px-3 pt-2 text-[11px] font-medium text-amber-800">
                  {csNotice}
                </p>
              ) : null}
              {quoteMsg ? (
                <div className="mx-3 mt-2 flex items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] px-2 py-1.5">
                  <Reply className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <p className="min-w-0 flex-1 truncate text-[12px] text-zinc-600">
                    {quoteMsg.text}
                  </p>
                  <button
                    type="button"
                    onClick={() => setQuoteMsg(null)}
                    className="grid h-7 w-7 place-items-center rounded-lg hover:bg-white"
                    aria-label="Bỏ trích dẫn"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : null}
              {pendingMedia ? (
                <div className="mx-3 mt-2 flex items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] p-2">
                  {pendingMedia.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pendingMedia.url}
                      alt="Xem trước"
                      className="h-14 w-14 rounded-lg object-cover"
                    />
                  ) : (
                    <span className="grid h-14 w-14 place-items-center rounded-lg bg-white text-[11px] text-zinc-500">
                      FILE
                    </span>
                  )}
                  <div className="min-w-0 flex-1 text-[12px] text-zinc-600">
                    <p className="truncate font-medium text-[#081c36]">
                      {pendingMedia.file.name}
                    </p>
                    <p>
                      {(pendingMedia.file.size / 1024).toFixed(0)} KB ·{" "}
                      {pendingMedia.kind === "file"
                        ? "PDF/DOC/CSV"
                        : pendingMedia.kind === "gif"
                          ? "GIF ≤5MB"
                          : "JPG/PNG ≤1MB"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearPendingMedia}
                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"
                    aria-label="Bỏ tệp"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : null}
              {stickerOpen && canReply ? (
                <ZaloOaStickerPanel
                  recent={recentStickers}
                  onPick={(id) => void sendSticker(id)}
                />
              ) : null}
              {templateMode && selectedId ? (
                <ZaloOaTemplateForms
                  mode={templateMode}
                  conversationId={selectedId}
                  templates={oaAccount?.templates || []}
                  phone={convInfo?.phone}
                  sending={sending}
                  onClose={() => setTemplateMode(null)}
                  onError={setSendError}
                  onSent={() => {
                    setTemplateMode(null);
                    if (selectedId) {
                      void loadThread(selectedId, { silent: true, markRead: false });
                    }
                  }}
                />
              ) : null}
              <form onSubmit={(e) => void onSend(e)} noValidate>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/jpg,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setMediaFile(f);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={docInputRef}
                  type="file"
                  accept=".pdf,.doc,.docx,.csv,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setMediaFile(f);
                    e.target.value = "";
                  }}
                />
                <div className="flex h-9 items-center gap-0 px-2 pt-1">
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    title="Sticker"
                    onClick={() => setStickerOpen((v) => !v)}
                    className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5] disabled:opacity-50"
                  >
                    <Smile className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    title="Gửi ảnh JPG/PNG/GIF"
                    onClick={() => fileInputRef.current?.click()}
                    className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5] disabled:opacity-50"
                  >
                    <ImageIcon className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    title="Đính kèm PDF/DOC/CSV (≤5MB)"
                    onClick={() => docInputRef.current?.click()}
                    className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5] disabled:opacity-50"
                  >
                    <Paperclip className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    title="Xin thông tin khách"
                    onClick={() =>
                      setTemplateMode((cur) =>
                        cur === "request_user_info" ? null : "request_user_info",
                      )
                    }
                    className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5] disabled:opacity-50"
                  >
                    <UserRound className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    title="Tin danh sách"
                    onClick={() =>
                      setTemplateMode((cur) => (cur === "list" ? null : "list"))
                    }
                    className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5] disabled:opacity-50"
                  >
                    <LayoutList className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={!canReply || sending}
                    onClick={() =>
                      setTemplateMode((cur) => (cur === "zbs" ? null : "zbs"))
                    }
                    className="ml-1 rounded-full bg-[var(--zd-blue)] px-2 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    Gửi ZBS
                  </button>
                  {convInfo?.zns.available ? (
                    <button
                      type="button"
                      disabled={!canReply || sending}
                      onClick={() =>
                        setTemplateMode((cur) => (cur === "zns" ? null : "zns"))
                      }
                      className="ml-1 rounded-full bg-amber-600 px-2 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                    >
                      Gửi ZNS
                    </button>
                  ) : null}
                </div>
                <div className="flex items-end gap-1 px-3 pb-2 pt-0.5">
                  <textarea
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onComposerKeyDown}
                    onPaste={onPaste}
                    placeholder={
                      !canSend
                        ? "Bạn không có quyền gửi tin nhắn"
                        : canReply
                          ? `Nhập tin nhắn tới ${selected.customerName}`
                          : "Chờ kết nối OA…"
                    }
                    disabled={!canReply || sending}
                    maxLength={2000}
                    className="max-h-36 min-h-[32px] min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-[14px] leading-[1.45] text-[#081c36] outline-none placeholder:text-[#8a94a6] disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={
                      !canReply ||
                      sending ||
                      (!draft.trim() && !pendingMedia)
                    }
                    className="mb-0.5 grid h-8 w-8 place-items-center rounded-full text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-40"
                    aria-label="Gửi"
                    title="Gửi"
                  >
                    {sending ? (
                      <Loader2 className="h-[18px] w-[18px] animate-spin" />
                    ) : (
                      <Send className="h-[18px] w-[18px]" aria-hidden />
                    )}
                  </button>
                </div>
              </form>
            </footer>
          </>
        ) : (
          <div className="grid flex-1 place-items-center bg-[var(--zd-chat-bg)] px-6 text-center">
            <div>
              <MessageCircle
                className="mx-auto h-10 w-10 text-zinc-300"
                aria-hidden
              />
              <p className="mt-3 text-sm font-semibold text-zinc-700">
                Chọn một hội thoại
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Inbox OA · Official API
              </p>
            </div>
          </div>
        )}
      </section>

      {infoOpen ? (
        <aside className="absolute inset-y-0 right-0 z-20 hidden w-[300px] shrink-0 flex-col overflow-hidden border-l border-[#e5e7eb] bg-white @min-[1050px]:static @min-[1050px]:flex">
          <ZaloOaInfoPanel
            conversationId={selected?.id ?? null}
            customerName={selected?.customerName ?? null}
            avatarUrl={selected?.avatarUrl ?? null}
            userId={selected?.userId ?? null}
            oaName={activeOa.oaName}
            oaId={zalo.oaId || activeOa.externalOaId}
            authorized={zalo.authorized}
            canEdit={canSend}
            refreshing={profileRefreshing}
            messages={threadMessages}
            info={convInfo}
            oaAccount={oaAccount}
            onInfoChange={setConvInfo}
            onRefreshProfile={() => void refreshProfile()}
            onClose={() => setInfoPref(false)}
          />
        </aside>
      ) : null}

      {infoOpen && selected ? (
        <div className="absolute inset-0 z-40 @min-[1050px]:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/30"
            aria-label="Đóng"
            onClick={() => setInfoPref(false)}
          />
          <div className="absolute inset-y-0 right-0 flex w-[min(100%,320px)] flex-col overflow-hidden bg-white shadow-xl">
            <ZaloOaInfoPanel
              conversationId={selected.id}
              customerName={selected.customerName}
              avatarUrl={selected.avatarUrl ?? null}
              userId={selected.userId ?? null}
              oaName={activeOa.oaName}
              oaId={zalo.oaId || activeOa.externalOaId}
              authorized={zalo.authorized}
              canEdit={canSend}
              refreshing={profileRefreshing}
              messages={threadMessages}
              info={convInfo}
              oaAccount={oaAccount}
              onInfoChange={setConvInfo}
              onRefreshProfile={() => void refreshProfile()}
              onClose={() => setInfoPref(false)}
            />
          </div>
        </div>
      ) : null}

      {settingsOpen && isAdmin ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30">
          <button
            type="button"
            className="absolute inset-0"
            aria-label="Đóng"
            onClick={() => setSettingsOpen(false)}
          />
          <div className="relative z-10 flex h-full w-full max-w-[360px] flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#eef0f2] px-4 py-3">
              <div>
                <p className="text-[15px] font-semibold text-[#081c36]">
                  Cài đặt OA
                </p>
                <p className="text-[12px] text-zinc-500">Official Account</p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#f0f2f5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-4">
              <div
                className={`rounded-xl px-3 py-3 text-[13px] ${
                  zalo.authorized
                    ? "bg-emerald-50 text-emerald-900"
                    : "bg-amber-50 text-amber-950"
                }`}
              >
                {zalo.authorized
                  ? "OA đã ủy quyền · inbox realtime"
                  : zalo.configured
                    ? "Đã cấu hình App ID — chờ cấp quyền"
                    : "Chưa cấu hình biến môi trường Zalo"}
              </div>
              <p className="text-[12px] text-zinc-500">
                {zalo.configured
                  ? `App ${zalo.appId} · OA ${zalo.oaId}`
                  : "Thiếu ZALO_APP_ID / ZALO_APP_SECRET / ZALO_OA_ID."}
              </p>
              {oaAccount?.oa ? (
                <p className="text-[12px] text-zinc-500">
                  {typeof oaAccount.oa.name === "string"
                    ? oaAccount.oa.name
                    : "OA"}
                  {typeof oaAccount.oa.num_follower === "number"
                    ? ` · ${oaAccount.oa.num_follower} người quan tâm`
                    : ""}
                  {typeof oaAccount.oa.package_name === "string"
                    ? ` · ${oaAccount.oa.package_name}`
                    : ""}
                </p>
              ) : null}
              <div className="flex flex-col gap-2">
                {zalo.configured ? (
                  <a
                    href={zalo.oauthStartPath}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--zd-blue)] px-3 py-2.5 text-[13px] font-medium text-white"
                  >
                    <Link2 className="h-4 w-4" aria-hidden />
                    {zalo.authorized ? "Cấp lại quyền OA" : "Cấp quyền OA"}
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setConnectOpen(true);
                  }}
                  className="rounded-full bg-[#ebecf0] px-3 py-2.5 text-[13px] font-medium text-[#081c36]"
                >
                  Chi tiết kết nối
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void loadList({ silent: true });
                    if (selectedId) {
                      void loadThread(selectedId, {
                        silent: true,
                        markRead: false,
                      });
                    }
                  }}
                  className="rounded-full border border-[#e5e7eb] bg-white px-3 py-2.5 text-[13px] font-medium text-[#081c36]"
                >
                  Làm mới inbox
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {isAdmin && connectOpen && activeOa ? (
        <ZaloConnectDialog
          oa={activeOa}
          zalo={zalo}
          onClose={() => setConnectOpen(false)}
        />
      ) : null}
    </div>
  );
}
