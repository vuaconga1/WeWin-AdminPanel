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
  Search,
  Send,
  UserRound,
  WifiOff,
} from "lucide-react";
import { PanelTopbar } from "@/components/panel-topbar";
import { ZaloConnectDialog } from "@/components/zalo/zalo-connect-dialog";
import {
  isZaloOaId,
  ZALO_CONVERSATIONS,
  ZALO_OA_ACCOUNTS,
  type ZaloConversation,
  type ZaloOaAccount,
  type ZaloOaId,
} from "@/lib/zalo/mock-data";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

type MobilePane = "inbox" | "thread";

type Props = {
  zalo: ZaloPublicConfig;
};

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

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "?"
  );
}

function sortConversations(rows: ZaloConversation[]): ZaloConversation[] {
  return [...rows].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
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

export function ZaloApp({ zalo }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const oaParam = searchParams.get("oa");

  const accounts = useMemo<ZaloOaAccount[]>(
    () =>
      ZALO_OA_ACCOUNTS.map((oa) => ({
        ...oa,
        externalOaId: zalo.oaId || oa.externalOaId,
        // Env configured ≠ OA API connected yet (OAuth/webhook still pending).
        connected: false,
        oaName: zalo.oaId
          ? `${oa.oaName} · OA ${zalo.oaId}`
          : oa.oaName,
      })),
    [zalo.oaId],
  );

  const [oaId, setOaId] = useState<ZaloOaId>(() =>
    isZaloOaId(oaParam) ? oaParam : "oa-wewin-shared",
  );
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [mobilePane, setMobilePane] = useState<MobilePane>("inbox");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const changeOa = useCallback(
    (next: ZaloOaId) => {
      setOaId(next);
      setSelectedId(null);
      setDraft("");
      setTagFilter(null);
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
      setDraft("");
      setTagFilter(null);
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

  const oaConversations = useMemo(
    () =>
      sortConversations(
        ZALO_CONVERSATIONS.filter((c) => c.oaId === oaId),
      ),
    [oaId],
  );

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of oaConversations) {
      for (const tag of c.tags) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "vi"));
  }, [oaConversations]);

  const conversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return oaConversations.filter((c) => {
      if (unreadOnly && c.unread <= 0) return false;
      if (tagFilter && !c.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        c.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [oaConversations, query, unreadOnly, tagFilter]);

  const filtersActive = unreadOnly || tagFilter !== null || query.trim().length > 0;

  useEffect(() => {
    if (selectedId && conversations.some((c) => c.id === selectedId)) return;
    if (oaConversations.length === 0) {
      setSelectedId(null);
      setMobilePane("inbox");
      return;
    }
    setSelectedId(conversations[0]?.id ?? null);
  }, [conversations, oaConversations.length, selectedId]);

  const selected: ZaloConversation | null = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const tabs = accounts.map((oa) => ({
    id: oa.id,
    label: oa.label,
    badge: oa.unread,
  }));

  const openThread = useCallback((id: string) => {
    setSelectedId(id);
    setMobilePane("thread");
    setCustomerOpen(false);
  }, []);

  const backToInbox = useCallback(() => {
    setMobilePane("inbox");
    setCustomerOpen(false);
  }, []);

  const clearFilters = useCallback(() => {
    setQuery("");
    setUnreadOnly(false);
    setTagFilter(null);
  }, []);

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

        <div
          className={`border-b border-wewin-border px-4 py-3 sm:px-5 ${
            zalo.configured
              ? "bg-emerald-50"
              : "bg-amber-50"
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
                    ? "OA đã ủy quyền · NTL + XVNT dùng chung"
                    : zalo.configured
                      ? "Đã cấu hình App ID / OA ID — chờ cấp quyền"
                      : "Chưa cấu hình biến môi trường Zalo"}
                </p>
                <ConnectionChip oa={{ ...activeOa, connected: zalo.authorized }} />
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${branchBadgeClass[activeOa.branch]}`}
                >
                  NTL + XVNT
                </span>
              </div>
              <p
                className={`mt-1 text-xs ${
                  zalo.configured ? "text-emerald-900/80" : "text-amber-900/80"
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
                  {zalo.authorized ? "Cấp lại quyền OA" : "Kết nối / Cấp quyền OA"}
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => setConnectOpen(true)}
                className={`inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-semibold shadow-sm transition ${
                  zalo.configured
                    ? "border-emerald-300 text-emerald-950 hover:bg-emerald-50/80"
                    : "border-amber-300 text-amber-950 hover:bg-amber-50/80"
                }`}
              >
                Chi tiết
              </button>
            </div>
          </div>
        </div>

        <div className="grid min-h-[min(70vh,720px)] lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(200px,260px)]">
          {/* Conversation list */}
          <aside
            className={`min-h-0 flex-col border-b border-wewin-border lg:border-b-0 lg:border-r ${
              mobilePane === "thread" ? "hidden lg:flex" : "flex"
            }`}
          >
            <div className="border-b border-wewin-border px-3 py-3">
              <label className="sr-only" htmlFor="zalo-search">
                Tìm hội thoại
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
                  aria-hidden
                />
                <input
                  id="zalo-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm tên, nội dung, nhãn…"
                  className="w-full rounded-xl border border-wewin-border bg-white py-2.5 pl-9 pr-3 text-sm text-zinc-900 outline-none ring-wewin-accent-blue placeholder:text-zinc-400 focus:ring-2"
                />
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((v) => !v)}
                  className={`${filterToggleBtn} ${
                    unreadOnly
                      ? "border-wewin-navy bg-wewin-accent-blue-bg text-wewin-navy"
                      : "border-wewin-border bg-white text-zinc-600 hover:bg-zinc-50"
                  }`}
                >
                  <Filter className="h-3 w-3" aria-hidden />
                  Chưa đọc
                </button>
                {filtersActive ? (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-[11px] font-semibold text-wewin-accent-blue hover:underline"
                  >
                    Xóa bộ lọc
                  </button>
                ) : null}
              </div>

              {tagOptions.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tagOptions.map((tag) => {
                    const active = tagFilter === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setTagFilter((prev) => (prev === tag ? null : tag))
                        }
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
                          active
                            ? "bg-wewin-navy text-white"
                            : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80"
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <p className="mt-2 text-[11px] font-medium text-zinc-500">
                {activeOa.oaName} · {conversations.length}
                {filtersActive ? ` / ${oaConversations.length}` : ""} hội thoại
              </p>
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
                    Khi follower nhắn tin qua Zalo, danh sách sẽ hiện ở đây.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConnectOpen(true)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-wewin-navy px-3 py-2 text-xs font-semibold text-white"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden />
                    Kết nối OA
                  </button>
                </li>
              ) : conversations.length === 0 ? (
                <li className="px-4 py-10 text-center text-sm text-zinc-500">
                  <p>Không có hội thoại phù hợp bộ lọc.</p>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-2 text-xs font-semibold text-wewin-accent-blue hover:underline"
                  >
                    Xóa bộ lọc
                  </button>
                </li>
              ) : (
                conversations.map((c) => {
                  const active = c.id === selectedId;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => openThread(c.id)}
                        className={`flex w-full items-start gap-3 border-b border-wewin-border/70 px-3 py-3 text-left transition ${
                          active
                            ? "bg-wewin-accent-blue-bg"
                            : "bg-white hover:bg-zinc-50/80"
                        }`}
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-wewin-navy text-xs font-bold text-white">
                          {initials(c.customerName)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-900">
                              {c.customerName}
                            </span>
                            {c.unread > 0 ? (
                              <span className="ml-auto shrink-0 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">
                                {c.unread}
                              </span>
                            ) : (
                              <span className="ml-auto shrink-0 text-[10px] tabular-nums text-zinc-400">
                                {formatVnTime(c.updatedAt)}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-xs text-zinc-500">
                            {c.preview}
                          </span>
                          {c.tags.length > 0 ? (
                            <span className="mt-1.5 flex flex-wrap gap-1">
                              {c.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600"
                                >
                                  {tag}
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </aside>

          {/* Thread */}
          <section
            className={`min-h-0 min-w-0 flex-col border-b border-wewin-border lg:border-b-0 lg:border-r ${
              mobilePane === "inbox" ? "hidden lg:flex" : "flex"
            }`}
          >
            {selected ? (
              <>
                <header className="flex items-center gap-2 border-b border-wewin-border px-3 py-3 sm:px-4">
                  <button
                    type="button"
                    onClick={backToInbox}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-wewin-border text-zinc-600 hover:bg-zinc-50 lg:hidden"
                    aria-label="Quay lại danh sách"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-wewin-accent-blue-bg text-xs font-bold text-wewin-navy">
                    {initials(selected.customerName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-zinc-900">
                      {selected.customerName}
                    </p>
                    <p className="truncate text-[11px] text-zinc-500">
                      Qua {activeOa.label}
                      {selected.phone ? ` · ${selected.phone}` : ""}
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

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#f7f8fb] px-4 py-4">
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
                        className={`flex ${fromAgent ? "justify-end" : "justify-start"}`}
                      >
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
                          <p className="whitespace-pre-wrap leading-relaxed">
                            {msg.text}
                          </p>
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
                  <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-900/90">
                    <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    Soạn tin bị khóa cho đến khi OA được kết nối.
                  </p>
                  <form
                    className="flex items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                    }}
                  >
                    <label className="sr-only" htmlFor="zalo-draft">
                      Soạn tin nhắn
                    </label>
                    <textarea
                      id="zalo-draft"
                      rows={2}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Soạn tin trả lời… (chờ kết nối OA)"
                      disabled
                      className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-wewin-border bg-zinc-50 px-3 py-2.5 text-sm text-zinc-500 outline-none"
                    />
                    <button
                      type="submit"
                      disabled
                      title="Gửi tin sẽ khả dụng sau khi kết nối API"
                      className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-wewin-navy px-4 text-sm font-semibold text-white opacity-50"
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
                    Danh sách bên trái theo OA đang mở.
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

          {/* Customer card — desktop column */}
          <aside className="hidden min-h-0 flex-col bg-white lg:flex">
            <CustomerPanel selected={selected} activeOa={activeOa} />
          </aside>
        </div>
      </section>

      {/* Mobile customer sheet */}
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

      {connectOpen ? (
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
            <span className="grid h-12 w-12 place-items-center rounded-full bg-wewin-accent-blue-bg text-sm font-bold text-wewin-navy">
              {initials(selected.customerName)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-zinc-900">
                {selected.customerName}
              </p>
              <p className="text-xs text-zinc-500">
                {selected.phone || "Chưa có SĐT"}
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

          <div>
            <p className="text-[11px] font-semibold text-zinc-500">Nhãn</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {selected.tags.length > 0 ? (
                selected.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800"
                  >
                    {tag}
                  </span>
                ))
              ) : (
                <span className="text-xs text-zinc-400">Chưa gắn nhãn</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-dashed border-wewin-border bg-zinc-50/80 px-3 py-3 text-xs text-zinc-500">
            Panel chi tiết (lịch sử mua, placement, consultant…) sẽ gắn khi
            có API OA.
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
