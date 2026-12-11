"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  Filter,
  Info,
  Link2,
  MessageCircle,
  Radio,
  Search,
  Send,
  UserRound,
  WifiOff,
} from "lucide-react";
import { PanelTopbar } from "@/components/panel-topbar";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { ZaloConnectDialog } from "@/components/zalo/zalo-connect-dialog";
import {
  useZaloSocket,
  type ZaloSocketStatus,
} from "@/hooks/use-zalo-socket";
import {
  isZaloOaId,
  ZALO_OA_ACCOUNTS,
  type ZaloConversation,
  type ZaloMessage,
  type ZaloOaAccount,
  type ZaloOaId,
} from "@/lib/zalo/mock-data";
import type {
  ZaloConversationListItemDto,
  ZaloMessageNewPayload,
  ZaloProfileUpdatedPayload,
} from "@/lib/zalo/realtime-events";
import type { ZaloPublicConfig } from "@/lib/zalo/types";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";

type MobilePane = "inbox" | "thread";

type Props = {
  zalo: ZaloPublicConfig;
  /** OA config / OAuth banner — ADMIN only. */
  isAdmin?: boolean;
};

type ListRow = ZaloConversationListItemDto;

/**
 * Backup poll (EPES ≥10s).
 * Still runs while socket is live so a missed Socket.IO push (WS upgrade
 * failure, tab slept through reconnect) cannot leave the inbox stale.
 */
const BACKUP_POLL_MS = 10_000;

const branchBadgeClass: Record<ZaloOaAccount["branch"], string> = {
  NTL: "bg-sky-50 text-sky-800",
  XVNT: "bg-violet-50 text-violet-800",
  ALL: "bg-wewin-accent-blue-bg text-wewin-navy",
};

const filterToggleBtn =
  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition";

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

function ConnectionChip({ oa }: { oa: ZaloOaAccount }) {
  if (oa.connected) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
        Đã kết nối
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
      <WifiOff className="h-3 w-3" aria-hidden />
      Chưa kết nối
    </span>
  );
}

function RealtimeChip({ status }: { status: ZaloSocketStatus }) {
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
        <Radio className="h-3 w-3" aria-hidden />
        Trực tiếp
      </span>
    );
  }
  if (status === "connecting") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" aria-hidden />
        Đang kết nối…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
      <WifiOff className="h-3 w-3" aria-hidden />
      Mất kết nối · đồng bộ chậm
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

export function ZaloApp({ zalo, isAdmin = false }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const oaParam = searchParams.get("oa");
  const accounts = useMemo<ZaloOaAccount[]>(
    () =>
      ZALO_OA_ACCOUNTS.map((oa) => ({
        ...oa,
        externalOaId: zalo.oaId || oa.externalOaId,
        connected: zalo.authorized,
        oaName: zalo.oaId
          ? `${oa.oaName} · OA ${zalo.oaId}`
          : oa.oaName,
        unread: 0,
      })),
    [zalo.oaId, zalo.authorized],
  );

  const [oaId, setOaId] = useState<ZaloOaId>(() =>
    isZaloOaId(oaParam) ? oaParam : "oa-wewin-shared",
  );
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [list, setList] = useState<ListRow[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<ZaloMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("inbox");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const changeOa = useCallback(
    (next: ZaloOaId) => {
      setOaId(next);
      setSelectedId(null);
      setThreadMessages([]);
      setDraft("");
      setUnreadOnly(false);
      setMobilePane("inbox");
      setCustomerOpen(false);
      window.history.replaceState(null, "", `${pathname}?oa=${next}`);
    },
    [pathname],
  );

  useEffect(() => {
    const next = isZaloOaId(oaParam) ? oaParam : "oa-wewin-shared";
    if (next !== oaId) {
      setOaId(next);
      setSelectedId(null);
      setThreadMessages([]);
      setDraft("");
      setMobilePane("inbox");
      setCustomerOpen(false);
    }
    if (oaParam !== next) {
      window.history.replaceState(null, "", `${pathname}?oa=${next}`);
    }
  }, [oaParam, oaId, pathname]);

  const activeOa = useMemo(
    () => accounts.find((o) => o.id === oaId) ?? accounts[0],
    [accounts, oaId],
  );

  const loadList = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setListLoading(true);
    try {
      const res = await fetch("/api/zalo/conversations?take=50", {
        cache: "no-store",
        credentials: "same-origin",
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
    } catch {
      if (!opts?.silent) setListError("NETWORK_ERROR");
    } finally {
      if (!opts?.silent) setListLoading(false);
    }
  }, []);

  const loadThread = useCallback(
    async (id: string, opts?: { silent?: boolean; markRead?: boolean }) => {
      if (!opts?.silent) setThreadLoading(true);
      try {
        const res = await fetch(
          `/api/zalo/conversations/${encodeURIComponent(id)}`,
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
            updatedAt?: string;
          };
        } | null;
        if (!res.ok || !json?.ok || !json.conversation) {
          if (!opts?.silent) setThreadMessages([]);
          return;
        }
        const conv = json.conversation;
        setThreadMessages(conv.messages || []);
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
        if (opts?.markRead !== false) {
          void fetch(`/api/zalo/conversations/${encodeURIComponent(id)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_read" }),
          });
        }
      } finally {
        if (!opts?.silent) setThreadLoading(false);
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
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void loadList({ silent: true });
      if (selectedId) {
        // Sync only — openThread / socket already marks read once.
        void loadThread(selectedId, { silent: true, markRead: false });
      }
    };
    const t = window.setInterval(tick, BACKUP_POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [loadList, loadThread, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setThreadMessages([]);
      return;
    }
    void loadThread(selectedId);
  }, [selectedId, loadThread]);

  const oaConversations = useMemo(
    () => list.map((row) => listToConversation(row)),
    [list],
  );

  const conversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return oaConversations.filter((c) => {
      if (unreadOnly && c.unread <= 0) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        (c.userId || "").toLowerCase().includes(q)
      );
    });
  }, [oaConversations, query, unreadOnly]);

  const filtersActive = unreadOnly || query.trim().length > 0;

  const selected: ZaloConversation | null = useMemo(() => {
    const row = list.find((c) => c.id === selectedId);
    if (!row) return null;
    return listToConversation(row, threadMessages);
  }, [list, selectedId, threadMessages]);

  const unreadTotal = useMemo(
    () => list.reduce((n, c) => n + c.unread, 0),
    [list],
  );

  const tabs = accounts.map((oa) => ({
    id: oa.id,
    label: oa.label,
    badge: unreadTotal,
  }));

  // Keep sidebar Zalo badge in sync when inbox unread changes (read / realtime).
  useEffect(() => {
    refreshSidebarNotices();
  }, [unreadTotal]);

  const openThread = useCallback((id: string) => {
    setSelectedId(id);
    setMobilePane("thread");
    setCustomerOpen(false);
    setSendError(null);
  }, []);

  const backToInbox = useCallback(() => {
    setMobilePane("inbox");
    setCustomerOpen(false);
  }, []);

  const clearFilters = useCallback(() => {
    setQuery("");
    setUnreadOnly(false);
  }, []);

  const canReply = zalo.authorized && Boolean(selectedId);

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !canReply || sending) return;
    const text = draft.trim();
    if (!text) return;

    const conversationId = selectedId;
    const optimisticId = `local_${Date.now()}`;
    const optimisticAt = new Date().toISOString();
    const optimisticMsg: ZaloMessage = {
      id: optimisticId,
      role: "agent",
      text,
      at: optimisticAt,
    };

    // Optimistic: show bubble immediately; Zalo openapi + Neon still run in background.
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

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-wewin-border bg-white shadow-sm">
        <PanelTopbar
          kicker="WeWIN · Zalo OA"
          ariaLabel="Chọn Official Account"
          tabs={tabs}
          activeId={oaId}
          onChange={(id) => {
            if (isZaloOaId(id)) changeOa(id);
          }}
        />

        {isAdmin ? (
          <div
            className={`border-b border-wewin-border px-4 py-3 sm:px-5 ${
              zalo.configured ? "bg-emerald-50" : "bg-amber-50"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    className={`text-sm font-semibold ${
                      zalo.configured ? "text-emerald-950" : "text-amber-950"
                    }`}
                  >
                    {zalo.authorized
                      ? "OA đã ủy quyền · inbox realtime"
                      : zalo.configured
                        ? "Đã cấu hình App ID / OA ID — chờ cấp quyền"
                        : "Chưa cấu hình biến môi trường Zalo"}
                  </p>
                  <ConnectionChip
                    oa={{ ...activeOa, connected: zalo.authorized }}
                  />
                  <RealtimeChip status={socketStatus} />
                  <button
                    type="button"
                    className="inline-flex items-center rounded-full border border-wewin-border bg-white px-2.5 py-0.5 text-[11px] font-semibold text-wewin-navy hover:bg-wewin-bg"
                    onClick={() => {
                      void loadList({ silent: true });
                      if (selectedId) {
                        void loadThread(selectedId, {
                          silent: true,
                          markRead: false,
                        });
                      }
                    }}
                  >
                    Làm mới
                  </button>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${branchBadgeClass[activeOa.branch]}`}
                  >
                    NTL + XVNT
                  </span>
                </div>
                <p
                  className={`mt-1 text-xs ${
                    zalo.configured
                      ? "text-emerald-900/80"
                      : "text-amber-900/80"
                  }`}
                >
                  {zalo.configured
                    ? `App ID ${zalo.appId} · OA ${zalo.oaId}. Callback ${zalo.oauthCallbackUrl}`
                    : "Thiếu ZALO_APP_ID / ZALO_APP_SECRET / ZALO_OA_ID trong env. Secret chỉ lưu trên server."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {zalo.configured ? (
                  <a
                    href={zalo.oauthStartPath}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-wewin-navy px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-wewin-navy-hover"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden />
                    {zalo.authorized
                      ? "Cấp lại quyền OA"
                      : "Kết nối / Cấp quyền OA"}
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setConnectOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-wewin-border bg-white px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                >
                  Chi tiết
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-b border-wewin-border bg-white px-4 py-2.5 sm:px-5">
            <RealtimeChip status={socketStatus} />
            <button
              type="button"
              className="inline-flex items-center rounded-full border border-wewin-border bg-white px-2.5 py-0.5 text-[11px] font-semibold text-wewin-navy hover:bg-wewin-bg"
              onClick={() => {
                void loadList({ silent: true });
                if (selectedId) {
                  void loadThread(selectedId, {
                    silent: true,
                    markRead: false,
                  });
                }
              }}
            >
              Làm mới
            </button>
          </div>
        )}

        <div className="grid min-h-[min(72vh,760px)] grid-cols-1 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)_minmax(220px,280px)]">
          <aside
            className={`min-h-0 flex-col border-b border-wewin-border lg:border-b-0 lg:border-r ${
              mobilePane === "thread" ? "hidden lg:flex" : "flex"
            }`}
          >
            <div className="border-b border-wewin-border px-3 py-3">
              <div className="flex items-center gap-2">
                <label className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Tìm tên, nội dung…"
                    className="w-full rounded-lg border border-wewin-border bg-white py-2 pl-8 pr-3 text-xs outline-none focus:border-wewin-navy"
                  />
                </label>
                <button
                  type="button"
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((v) => !v)}
                  className={`${filterToggleBtn} ${
                    unreadOnly
                      ? "border-wewin-navy bg-wewin-navy text-white"
                      : "border-wewin-border bg-white text-zinc-600"
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" aria-hidden />
                  Chưa đọc
                </button>
              </div>

              <p className="mt-2 text-[11px] font-medium text-zinc-500">
                {activeOa.oaName} · {conversations.length} hội thoại
                {listLoading ? " · đang tải…" : ""}
                {listError ? ` · lỗi ${listError}` : ""}
              </p>
              {filtersActive ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-1 text-[11px] font-semibold text-wewin-accent-blue hover:underline"
                >
                  Xóa bộ lọc
                </button>
              ) : null}
            </div>

            <ul className="min-h-0 flex-1 overflow-y-auto">
              {oaConversations.length === 0 ? (
                <li className="px-4 py-12 text-center">
                  <MessageCircle
                    className="mx-auto h-10 w-10 text-zinc-300"
                    aria-hidden
                  />
                  <p className="mt-3 text-sm font-semibold text-zinc-700">
                    OA chưa có hội thoại
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Khi follower nhắn tin vào OA, tin sẽ đẩy realtime vào đây.
                  </p>
                  {isAdmin && !zalo.authorized ? (
                    <button
                      type="button"
                      onClick={() => setConnectOpen(true)}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-wewin-navy px-3 py-2 text-xs font-semibold text-white"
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
                        onClick={() => openThread(c.id)}
                        className={`flex w-full items-center gap-3 border-b border-wewin-border/70 px-3 py-3 text-left transition ${
                          active
                            ? "bg-wewin-accent-blue-bg"
                            : "bg-white hover:bg-zinc-50/80"
                        }`}
                      >
                        <ZaloAvatar
                          name={c.customerName}
                          avatarUrl={c.avatarUrl}
                          sizeClass="h-11 w-11"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span
                              className={`truncate text-sm ${
                                c.unread > 0
                                  ? "font-bold text-zinc-950"
                                  : "font-semibold text-zinc-900"
                              }`}
                            >
                              {c.customerName}
                            </span>
                            <span className="ml-auto shrink-0 text-[10px] tabular-nums text-zinc-400">
                              {formatListTime(c.updatedAt)}
                            </span>
                          </span>
                          <span className="mt-0.5 flex items-center gap-2">
                            <span
                              className={`line-clamp-1 min-w-0 flex-1 text-xs ${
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
          </aside>

          <section
            className={`min-h-0 min-w-0 flex-col border-b border-wewin-border lg:border-b-0 lg:border-r ${
              mobilePane === "inbox" ? "hidden lg:flex" : "flex"
            }`}
          >
            {selected ? (
              <>
                <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-wewin-border bg-white/95 px-3 py-3 backdrop-blur sm:px-4">
                  <button
                    type="button"
                    onClick={backToInbox}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-wewin-border text-zinc-600 hover:bg-zinc-50 lg:hidden"
                    aria-label="Quay lại danh sách"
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
                    <p className="truncate text-base font-bold text-zinc-900">
                      {selected.customerName}
                    </p>
                    <p className="truncate text-[11px] text-zinc-500">
                      Qua {activeOa.label}
                      {selected.userId ? ` · UID ${selected.userId}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomerOpen(true)}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-wewin-border px-2.5 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 lg:hidden"
                  >
                    <UserRound className="h-4 w-4" aria-hidden />
                    Khách
                  </button>
                </header>

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[linear-gradient(180deg,#f4f6fb_0%,#eef1f7_100%)] px-4 py-4">
                  {threadLoading && threadMessages.length === 0 ? (
                    <p className="text-center text-xs text-zinc-400">
                      Đang tải tin nhắn…
                    </p>
                  ) : null}
                  {selected.messages.map((msg) => {
                    if (msg.role === "system") {
                      return (
                        <p
                          key={msg.id}
                          className="text-center text-[11px] font-medium text-zinc-400"
                        >
                          {msg.text}
                        </p>
                      );
                    }
                    const fromAgent = msg.role === "agent";
                    return (
                      <div
                        key={msg.id}
                        className={`flex items-end gap-2 ${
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
                          className={`max-w-[min(100%,420px)] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                            fromAgent
                              ? "rounded-br-md bg-wewin-navy text-white"
                              : "rounded-bl-md border border-wewin-border bg-white text-zinc-800"
                          }`}
                        >
                          {fromAgent && msg.agentName ? (
                            <p className="mb-1 text-[10px] font-semibold text-wewin-gold-soft">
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
                              className={`mt-0.5 rounded-lg object-contain ${
                                msg.mediaType === "sticker"
                                  ? "max-h-32 max-w-[8rem]"
                                  : "max-h-56 max-w-full"
                              }`}
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <p className="whitespace-pre-wrap leading-relaxed">
                              {msg.text}
                            </p>
                          )}
                          {msg.mediaUrl && msg.text ? (
                            <p
                              className={`mt-1 text-[10px] ${
                                fromAgent ? "text-white/70" : "text-zinc-500"
                              }`}
                            >
                              {msg.text}
                            </p>
                          ) : null}
                          <p
                            className={`mt-1 text-[10px] tabular-nums ${
                              fromAgent ? "text-white/60" : "text-zinc-400"
                            }`}
                          >
                            {formatVnTime(msg.at)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <footer className="border-t border-wewin-border bg-white px-3 py-3">
                  {!zalo.authorized ? (
                    <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-900/90">
                      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Cần ủy quyền OA để gửi tin trả lời.
                    </p>
                  ) : null}
                  {sendError ? (
                    <p className="mb-2 text-[11px] font-medium text-rose-700">
                      {sendError === "ZALO_NOT_AUTHORIZED"
                        ? "Gửi thất bại: OA chưa cấp quyền hoặc token hết hạn — bấm «Cấp quyền OA» rồi thử lại."
                        : `Gửi thất bại: ${sendError}`}
                    </p>
                  ) : null}
                  <form className="flex items-end gap-2" onSubmit={onSend} noValidate>
                    <label className="sr-only" htmlFor="zalo-draft">
                      Soạn tin nhắn
                    </label>
                    <textarea
                      id="zalo-draft"
                      rows={2}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={
                        canReply
                          ? "Soạn tin trả lời…"
                          : "Soạn tin trả lời… (chờ kết nối OA)"
                      }
                      disabled={!canReply || sending}
                      maxLength={2000}
                      className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-wewin-border bg-white px-3 py-2.5 text-sm text-zinc-800 outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
                    />
                    <button
                      type="submit"
                      disabled={!canReply || sending || !draft.trim()}
                      className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-wewin-navy px-4 text-sm font-semibold text-white transition enabled:hover:bg-wewin-navy-hover disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" aria-hidden />
                      Gửi
                    </button>
                  </form>
                </footer>
              </>
            ) : oaConversations.length > 0 ? (
              <div className="grid flex-1 place-items-center px-6 py-16 text-center">
                <div>
                  <MessageCircle
                    className="mx-auto h-10 w-10 text-zinc-300"
                    aria-hidden
                  />
                  <p className="mt-3 text-sm font-semibold text-zinc-700">
                    Chọn một hội thoại
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Avatar và tên khách hiện bên trái khi webhook/OA API đã enrich.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMobilePane("inbox")}
                    className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-wewin-accent-blue lg:hidden"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Mở danh sách
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid flex-1 place-items-center px-6 py-16 text-center text-sm text-zinc-500">
                Chưa có thread để hiển thị.
              </div>
            )}
          </section>

          <aside className="hidden min-h-0 flex-col bg-white lg:flex">
            <CustomerPanel selected={selected} activeOa={activeOa} />
          </aside>
        </div>
      </section>

      {customerOpen && selected ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="presentation">
          <button
            type="button"
            className="absolute inset-0 bg-wewin-navy/40"
            aria-label="Đóng thông tin khách"
            onClick={() => setCustomerOpen(false)}
          />
          <div className="absolute bottom-0 left-0 right-0 max-h-[85vh] overflow-hidden rounded-t-2xl border border-wewin-border bg-white shadow-2xl">
            <div className="flex max-h-[85vh] flex-col">
              <div className="flex justify-center py-2">
                <span className="h-1 w-10 rounded-full bg-zinc-300" aria-hidden />
              </div>
              <div className="flex items-center justify-between border-b border-wewin-border px-4 py-3">
                <p className="text-sm font-bold text-zinc-900">Khách hàng</p>
                <button
                  type="button"
                  onClick={() => setCustomerOpen(false)}
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-zinc-500 hover:bg-zinc-100"
                >
                  Đóng
                </button>
              </div>
              <div className="min-h-0 overflow-y-auto">
                <CustomerPanel
                  selected={selected}
                  activeOa={activeOa}
                  compactTop
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {isAdmin && connectOpen ? (
        <ZaloConnectDialog
          oa={activeOa}
          zalo={zalo}
          onClose={() => setConnectOpen(false)}
        />
      ) : null}
    </div>
  );
}

function CustomerPanel({
  selected,
  activeOa,
  compactTop = false,
}: {
  selected: ZaloConversation | null;
  activeOa: ZaloOaAccount;
  compactTop?: boolean;
}) {
  return (
    <>
      {!compactTop ? (
        <div className="border-b border-wewin-border px-4 py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
            Khách hàng
          </p>
        </div>
      ) : null}
      {selected ? (
        <div className="space-y-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <ZaloAvatar
              name={selected.customerName}
              avatarUrl={selected.avatarUrl}
              sizeClass="h-14 w-14"
              textClass="text-base"
            />
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-zinc-900">
                {selected.customerName}
              </p>
              <p className="break-all text-xs text-zinc-500">
                {selected.userId || "—"}
              </p>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold text-zinc-500">OA đang dùng</p>
            <p className="mt-1 text-sm font-medium text-zinc-900">
              {activeOa.oaName}
            </p>
            <p className="mt-1">
              <ConnectionChip oa={activeOa} />
            </p>
          </div>

          <div className="rounded-xl border border-dashed border-wewin-border bg-zinc-50/80 px-3 py-3 text-xs text-zinc-500">
            Tên và avatar lấy từ OA API user/detail (cần quyền quản lý thông tin
            người dùng trên Zalo Developers). Cập nhật realtime khi enrich xong.
          </div>
        </div>
      ) : (
        <div className="grid flex-1 place-items-center px-4 py-10 text-center text-xs text-zinc-400">
          <UserRound className="mb-2 h-8 w-8" aria-hidden />
          Chưa chọn hội thoại
        </div>
      )}
    </>
  );
}
