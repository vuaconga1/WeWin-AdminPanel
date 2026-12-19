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
  ImagePlus,
  Info,
  Link2,
  Loader2,
  MessageCircle,
  Paperclip,
  Radio,
  Search,
  Send,
  Settings2,
  WifiOff,
  X,
} from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { ZaloConnectDialog } from "@/components/zalo/zalo-connect-dialog";
import { ZaloOaInfoPanel } from "@/components/zalo/zalo-oa-info-panel";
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
  ZaloProfileUpdatedPayload,
} from "@/lib/zalo/realtime-events";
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<ZaloMessage[]>([]);
  const [threadHasMore, setThreadHasMore] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [pendingImage, setPendingImage] = useState<{
    file: File;
    url: string;
  } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("inbox");
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [profileRefreshing, setProfileRefreshing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const listInFlight = useRef<Promise<void> | null>(null);
  const lastCatchUp = useRef(0);
  const hubActiveRef = useRef(active);
  hubActiveRef.current = active;
  const hubWasActive = useRef(active);

  const clearPendingImage = useCallback(() => {
    setPendingImage((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const setImageFile = useCallback(
    (file: File | null) => {
      clearPendingImage();
      if (!file) return;
      if (!isImageFile(file)) {
        setSendError("INVALID_IMAGE_TYPE");
        return;
      }
      if (file.size > IMAGE_MAX_BYTES) {
        setSendError("IMAGE_TOO_LARGE");
        return;
      }
      setSendError(null);
      setPendingImage({ file, url: URL.createObjectURL(file) });
    },
    [clearPendingImage],
  );

  const fetchList = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setListLoading(true);
    try {
      const res = await fetch("/api/zalo/conversations?take=50", {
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
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !Array.isArray(json.conversations)) {
        if (!opts?.silent) setListError(json?.code || "LOAD_FAILED");
        return;
      }
      setListError(null);
      setList(json.conversations);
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
    if (listInFlight.current) return listInFlight.current;
    const request = fetchList(opts).finally(() => {
      listInFlight.current = null;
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

  const socketStatus = useZaloSocket(selectedId, {
    onConversationUpsert,
    onMessageNew,
    onProfileUpdated,
  });

  useEffect(() => {
    lastCatchUp.current = Date.now();
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const tick = () => {
      if (!hubActiveRef.current || document.visibilityState === "hidden") return;
      const now = Date.now();
      const minimum = socketStatus === "live" ? LIVE_RECONCILE_MS : BACKUP_POLL_MS;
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
  }, [loadList, loadThread, selectedId, socketStatus]);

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
    clearPendingImage();
    setSendError(null);
    setInfoOpen(false);
    if (!selectedId) {
      setThreadMessages([]);
      setThreadHasMore(false);
      return;
    }
    void loadThread(selectedId);
  }, [selectedId, loadThread, clearPendingImage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [threadMessages.length, selectedId]);

  const conversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((c) => {
      if (unreadOnly && c.unread <= 0) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        (c.userId || "").toLowerCase().includes(q)
      );
    });
  }, [list, query, unreadOnly]);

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

  const canReply = canSend && zalo.authorized && Boolean(selectedId);

  async function refreshProfile() {
    if (!selectedId) return;
    setProfileRefreshing(true);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(selectedId)}?refreshProfile=1&take=80`,
        { cache: "no-store", credentials: "same-origin" },
      );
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
          body: JSON.stringify({ text }),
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
    } catch {
      setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(text);
      setSendError("NETWORK_ERROR");
    } finally {
      setSending(false);
    }
  }

  async function sendImage(file: File, caption: string) {
    if (!selectedId || !canReply || sending) return;
    const conversationId = selectedId;
    const optimisticId = `local_img_${Date.now()}`;
    const optimisticAt = new Date().toISOString();
    const localUrl = URL.createObjectURL(file);
    const optimisticMsg: ZaloMessage = {
      id: optimisticId,
      role: "agent",
      text: caption || "[Ảnh]",
      at: optimisticAt,
      mediaType: "image",
      mediaUrl: localUrl,
    };

    clearPendingImage();
    setDraft("");
    setSendError(null);
    setSending(true);
    setThreadMessages((prev) => [...prev, optimisticMsg]);
    setList((prev) => {
      const current = prev.find((r) => r.id === conversationId);
      if (!current) return prev;
      return upsertListRow(prev, {
        ...current,
        preview: (caption || "[Ảnh]").slice(0, 500),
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
      URL.revokeObjectURL(localUrl);
      if (!res.ok || !json?.ok || !json.message) {
        setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        setDraft(caption);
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
    } catch {
      URL.revokeObjectURL(localUrl);
      setThreadMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setDraft(caption);
      setSendError("NETWORK_ERROR");
    } finally {
      setSending(false);
    }
  }

  async function onSend(e?: FormEvent) {
    e?.preventDefault();
    if (!canReply || sending) return;
    const text = draft.trim();
    if (pendingImage) {
      await sendImage(pendingImage.file, text);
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
          setImageFile(file);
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
    if (file) setImageFile(file);
  }

  const sendErrorLabel =
    sendError === "ZALO_NOT_AUTHORIZED"
      ? "OA chưa cấp quyền hoặc token hết hạn."
      : sendError === "IMAGE_TOO_LARGE"
        ? "Ảnh vượt quá 1MB (giới hạn OA)."
        : sendError === "INVALID_IMAGE_TYPE"
          ? "Chỉ hỗ trợ JPG/PNG."
          : sendError
            ? `Gửi thất bại: ${sendError}`
            : null;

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
                title="Thông tin khách"
                onClick={() => setInfoOpen((v) => !v)}
                className={`grid h-9 w-9 place-items-center rounded-lg @min-[1050px]:hidden ${
                  infoOpen
                    ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                    : "text-zinc-600 hover:bg-[#f0f2f5]"
                }`}
              >
                <Info className="h-4 w-4" aria-hidden />
              </button>
            </header>

            <div className="relative min-h-0 flex-1 overflow-y-auto bg-[var(--zd-chat-bg)] px-4 py-3">
              {dragOver ? (
                <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-[var(--zd-blue)]/10 backdrop-blur-[1px]">
                  <p className="rounded-xl bg-white px-4 py-3 text-sm font-semibold text-[var(--zd-blue)] shadow-sm">
                    Thả ảnh JPG/PNG (≤1MB) để gửi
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
                      {msg.mediaUrl &&
                      (msg.mediaType === "sticker" ||
                        msg.mediaType === "image") ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={msg.mediaUrl}
                          alt={msg.text || msg.mediaType || "media"}
                          className={`rounded-lg object-contain ${
                            msg.mediaType === "sticker"
                              ? "max-h-32 max-w-[8rem]"
                              : "max-h-56 max-w-full"
                          }`}
                          referrerPolicy="no-referrer"
                        />
                      ) : msg.mediaType === "image" && !msg.mediaUrl ? (
                        <p className="inline-flex items-center gap-1 text-[13px] text-zinc-600">
                          <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                          {msg.text || "[Ảnh]"}
                        </p>
                      ) : (
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {msg.text}
                        </p>
                      )}
                      {msg.mediaUrl &&
                      msg.text &&
                      msg.text !== "[Ảnh]" &&
                      msg.mediaType !== "sticker" ? (
                        <p className="mt-1 text-[12px] text-zinc-600">
                          {msg.text}
                        </p>
                      ) : null}
                      <p className="mt-1 text-[10px] tabular-nums text-zinc-400">
                        {formatVnTime(msg.at)}
                      </p>
                    </div>
                  </div>
                  </Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <footer className="border-t border-[#eef0f2] bg-white px-3 py-2.5">
              {!zalo.authorized ? (
                <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-800">
                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Cần ủy quyền OA để gửi tin.
                </p>
              ) : null}
              {sendErrorLabel ? (
                <p className="mb-2 text-[11px] font-medium text-rose-700">
                  {sendErrorLabel}
                </p>
              ) : null}
              {pendingImage ? (
                <div className="mb-2 flex items-center gap-2 rounded-xl border border-[#e5e7eb] bg-[#f7f8fa] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={pendingImage.url}
                    alt="Xem trước"
                    className="h-14 w-14 rounded-lg object-cover"
                  />
                  <div className="min-w-0 flex-1 text-[12px] text-zinc-600">
                    <p className="truncate font-medium text-[#081c36]">
                      {pendingImage.file.name}
                    </p>
                    <p>
                      {(pendingImage.file.size / 1024).toFixed(0)} KB · JPG/PNG
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearPendingImage}
                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-white"
                    aria-label="Bỏ ảnh"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : null}
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => void onSend(e)}
                noValidate
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/jpg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setImageFile(f);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={!canReply || sending}
                  title="Đính kèm ảnh (≤1MB)"
                  onClick={() => fileInputRef.current?.click()}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-50"
                >
                  <Paperclip className="h-5 w-5" aria-hidden />
                </button>
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onComposerKeyDown}
                  onPaste={onPaste}
                  placeholder={
                    !canSend ? "Bạn không có quyền gửi tin nhắn" : canReply ? "Nhập tin nhắn…" : "Chờ kết nối OA…"
                  }
                  disabled={!canReply || sending}
                  maxLength={2000}
                  className="max-h-28 min-h-[2.5rem] min-w-0 flex-1 resize-none rounded-2xl bg-[#ebecf0] px-3 py-2.5 text-[14px] text-[#081c36] outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={
                    !canReply ||
                    sending ||
                    (!draft.trim() && !pendingImage)
                  }
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--zd-blue)] text-white disabled:opacity-50"
                  aria-label="Gửi"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden />
                  )}
                </button>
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

      <aside
        className="hidden w-[300px] shrink-0 flex-col border-l border-[#e5e7eb] bg-white @min-[1050px]:flex"
      >
        <ZaloOaInfoPanel
          customerName={selected?.customerName ?? null}
          avatarUrl={selected?.avatarUrl ?? null}
          userId={selected?.userId ?? null}
          oaName={activeOa.oaName}
          oaId={zalo.oaId || activeOa.externalOaId}
          authorized={zalo.authorized}
          refreshing={profileRefreshing}
          onRefreshProfile={() => void refreshProfile()}
        />
      </aside>

      {infoOpen && selected ? (
        <div className="absolute inset-0 z-40 @min-[1050px]:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/30"
            aria-label="Đóng"
            onClick={() => setInfoOpen(false)}
          />
          <div className="absolute inset-y-0 right-0 flex w-[min(100%,320px)] flex-col overflow-y-auto bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#eef0f2] px-3 py-2">
              <p className="text-sm font-semibold text-[#081c36]">Khách hàng</p>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#f0f2f5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ZaloOaInfoPanel
              customerName={selected.customerName}
              avatarUrl={selected.avatarUrl ?? null}
              userId={selected.userId ?? null}
              oaName={activeOa.oaName}
              oaId={zalo.oaId || activeOa.externalOaId}
              authorized={zalo.authorized}
              refreshing={profileRefreshing}
              onRefreshProfile={() => void refreshProfile()}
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
