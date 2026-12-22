"use client";

import { useAllowedTab } from "@/hooks/use-allowed-tab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Megaphone,
  Plus,
} from "lucide-react";
import {
  BUG_PAGE_SIZE,
  PRIORITY_LABEL,
  PRIORITY_ROW_TONE,
  PRIORITY_SWATCH,
  STATUS_LABEL,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TEAMS,
  ticketErrorMessage,
} from "@/lib/tickets/constants";
import type {
  ArchiveMonth,
  BugList,
  FeatureItem,
  FeatureList,
} from "@/lib/tickets/types";
import {
  formatVnDate,
  jsonInit,
  ticketFetch,
  TicketApiError,
  vnCurrentMonth,
} from "@/components/tickets/api";
import {
  BugCreateDialog,
  BugDetailDialog,
  FeatureDialog,
  ghostBtn,
  inputClass,
  primaryBtn,
  StatusPill,
} from "@/components/tickets/dialogs";
import { refreshSidebarNotices } from "@/lib/sidebar-notices-events";
import { PanelTopbar } from "@/components/panel-topbar";
import {
  cachedFetch,
  invalidateCachePrefix,
  peekCache,
} from "@/lib/client-cache";

type Tab = "all" | "bugs" | "features" | "archive";

const TICKETS_CACHE_PREFIX = "/api/tickets";
const TICKETS_TTL_MS = 30_000;

const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "Tổng quan" },
  { id: "bugs", label: "Bug Tickets" },
  { id: "features", label: "Tính năng mới" },
  { id: "archive", label: "Lưu trữ theo tháng" },
];

type Props = { allowed: string[]; canReport: boolean; canTriage: boolean; canPost: boolean; canEdit: boolean; canDelete: boolean; reporterName: string };

/** Shift a "YYYY-MM" value by `delta` months. Empty or invalid falls back to the current month. */
function shiftMonth(value: string, delta: number): string {
  const base = /^\d{4}-\d{2}$/.test(value) ? value : vnCurrentMonth();
  const [year, month] = base.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

const monthStepBtn =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-wewin-border bg-white text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900";

type DialogState =
  | { type: "none" }
  | { type: "bug-create" }
  | { type: "bug-detail"; id: string }
  | { type: "feature"; feature: FeatureItem | null };

export function TicketsApp({ allowed, canReport, canTriage, canPost, canEdit, canDelete, reporterName }: Props) {
  const [tab, changeTab] = useAllowedTab<Tab>(allowed);
  const canReadBugs = allowed.includes("bugs");
  const [month, setMonth] = useState(vnCurrentMonth());
  const [team, setTeam] = useState("");
  const [status, setStatus] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [bugs, setBugs] = useState<BugList | null>(null);
  const [features, setFeatures] = useState<FeatureList | null>(null);
  const [archive, setArchive] = useState<ArchiveMonth[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ type: "none" });
  const [reloadKey, setReloadKey] = useState(0);
  // Guards the auto-read on features-tab open so reload loops / manual
  // "mark unread" toggles do not re-read immediately.
  const autoReadRef = useRef(false);
  const bugsSeenRef = useRef(false);

  // Visiting /tickets marks new bug tickets as seen for the sidebar badge
  // (does not require resolving tickets).
  useEffect(() => {
    if (!canReadBugs || bugsSeenRef.current) return;
    bugsSeenRef.current = true;
    void (async () => {
      try {
        await ticketFetch("/api/tickets/bugs/seen", jsonInit("POST", {}));
        refreshSidebarNotices();
      } catch {
        bugsSeenRef.current = false;
      }
    })();
  }, [canReadBugs]);

  // Debounce free-text search so we do not hit the API on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    if (month) p.set("month", month);
    if (team) p.set("team", team);
    if (status) p.set("status", status);
    if (q) p.set("q", q);
    return p;
  }, [month, team, status, q]);

  const needBugs = (tab === "all" || tab === "bugs") && canReadBugs;
  const needFeatures = (tab === "all" || tab === "features") && allowed.includes("features");

  useEffect(() => {
    if (!needBugs && !needFeatures && tab !== "archive") return;
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    setError(null);

    const tasks: Promise<void>[] = [];
    let showedCache = false;

    if (needBugs) {
      const p = new URLSearchParams(query);
      p.set("page", String(page));
      const url = `/api/tickets/bugs?${p}`;
      const cached = peekCache<BugList>(url);
      if (cached) {
        setBugs(cached);
        showedCache = true;
      }
      tasks.push(
        cachedFetch(url, () => ticketFetch<BugList>(url, { signal }), TICKETS_TTL_MS).then(
          setBugs,
        ),
      );
    }
    if (needFeatures) {
      const p = new URLSearchParams();
      if (month) p.set("month", month);
      if (q) p.set("q", q);
      const url = `/api/tickets/features?${p}`;
      const cached = peekCache<FeatureList>(url);
      if (cached) {
        setFeatures(cached);
        showedCache = true;
      }
      tasks.push(
        cachedFetch(
          url,
          () => ticketFetch<FeatureList>(url, { signal }),
          TICKETS_TTL_MS,
        ).then(setFeatures),
      );
    }
    if (tab === "archive") {
      const url = "/api/tickets/archive";
      const cached = peekCache<{ months: ArchiveMonth[] }>(url);
      if (cached) {
        setArchive(cached.months);
        showedCache = true;
      }
      tasks.push(
        cachedFetch(
          url,
          () => ticketFetch<{ months: ArchiveMonth[] }>(url, { signal }),
          TICKETS_TTL_MS,
        ).then((r) => setArchive(r.months)),
      );
    }

    if (!showedCache) setLoading(true);

    Promise.all(tasks)
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          ticketErrorMessage(err instanceof TicketApiError ? err.code : null),
        );
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [tab, needBugs, needFeatures, query, month, q, page, reloadKey]);

  const reload = useCallback(() => {
    invalidateCachePrefix(TICKETS_CACHE_PREFIX);
    setReloadKey((k) => k + 1);
    refreshSidebarNotices();
  }, []);

  // Opening the features tab counts as read — no per-item button needed.
  useEffect(() => {
    if (tab !== "features") {
      autoReadRef.current = false;
      return;
    }
    if (!features || features.unread === 0 || autoReadRef.current) return;
    autoReadRef.current = true;
    void (async () => {
      try {
        await ticketFetch(
          "/api/tickets/features/read-all",
          jsonInit("POST", {}),
        );
        setFeatures((prev) =>
          prev
            ? {
                ...prev,
                unread: 0,
                items: prev.items.map((f) => ({ ...f, read: true })),
              }
            : prev,
        );
        refreshSidebarNotices();
      } catch {
        autoReadRef.current = false;
      }
    })();
  }, [tab, features]);
  const closeDialog = useCallback(() => setDialog({ type: "none" }), []);

  function changeFilter(fn: () => void) {
    fn();
    setPage(1);
  }

  function resetFilters() {
    setMonth("");
    setTeam("");
    setStatus("");
    setSearchInput("");
    setQ("");
    setPage(1);
  }

  async function toggleRead(f: FeatureItem) {
    try {
      await ticketFetch(
        `/api/tickets/features/${f.id}/read`,
        jsonInit("POST", { read: !f.read }),
      );
      reload();
    } catch (err) {
      setError(
        ticketErrorMessage(err instanceof TicketApiError ? err.code : null),
      );
    }
  }

  function pickCard(next: string) {
    setStatus(next);
    setPage(1);
    changeTab("bugs");
  }

  const exportHref = `/api/tickets/export?${query}`;
  const totalPages = bugs ? Math.max(1, Math.ceil(bugs.total / BUG_PAGE_SIZE)) : 1;

  return (
    <div className="overflow-hidden rounded-2xl border border-white/70 shadow-[inset_-1px_0_0_rgb(37_64_160/0.06),0_8px_28px_rgb(13_27_62/0.06)]">
      <PanelTopbar
        kicker="IT Help Desk"
        ariaLabel="Khu vực IT Help Desk"
        tabs={TABS.filter(item => allowed.includes(item.id)).map((item) => ({
          ...item,
          badge:
            item.id === "features" && features ? features.unread : undefined,
        }))}
        activeId={tab}
        onChange={(id) => changeTab(id as Tab)}
        refreshing={loading}
        onRefresh={reload}
      />

      <div className="space-y-5 bg-[radial-gradient(120%_40%_at_0%_100%,rgb(212_175_55/0.1),transparent_70%),linear-gradient(180deg,rgb(255_255_255/0.92)_0%,rgb(236_241_255/0.9)_45%,rgb(214_223_249/0.88)_100%)] p-5 sm:p-6">
      {tab === "all" && !needBugs && !needFeatures && (
        <p className="rounded-xl bg-white p-5 text-sm text-zinc-600">Bạn chưa được cấp quyền xem Bug Tickets hoặc Tính năng mới.</p>
      )}
      {needBugs || needFeatures ? (
        <div className="flex flex-wrap gap-2 rounded-xl border border-wewin-border bg-white p-3 shadow-sm">
          <div className="inline-flex w-full min-w-0 items-center gap-1 sm:w-auto">
            <button
              type="button"
              className={monthStepBtn}
              aria-label="Tháng trước"
              onClick={() =>
                changeFilter(() => setMonth((current) => shiftMonth(current, -1)))
              }
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <input
              type="month"
              aria-label="Tháng"
              className={`${inputClass} min-w-0 flex-1 sm:max-w-52`}
              value={month}
              onChange={(e) => changeFilter(() => setMonth(e.target.value))}
            />
            <button
              type="button"
              className={monthStepBtn}
              aria-label="Tháng sau"
              onClick={() =>
                changeFilter(() => setMonth((current) => shiftMonth(current, 1)))
              }
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
          {needBugs ? (
            <>
              <select
                aria-label="Team"
                className={`${inputClass} sm:w-auto`}
                value={team}
                onChange={(e) => changeFilter(() => setTeam(e.target.value))}
              >
                <option value="">Tất cả team</option>
                {TICKET_TEAMS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <select
                aria-label="Trạng thái"
                className={`${inputClass} sm:w-auto`}
                value={status}
                onChange={(e) => changeFilter(() => setStatus(e.target.value))}
              >
                <option value="">Tất cả trạng thái</option>
                {TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <input
            type="search"
            aria-label="Tìm kiếm"
            placeholder="Tìm mã ticket, lỗi, người phụ trách..."
            maxLength={100}
            className={`${inputClass} min-w-[200px] flex-1`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <button type="button" className={ghostBtn} onClick={resetFilters}>
            Xóa lọc
          </button>
          <a href={exportHref} className={ghostBtn} download>
            <Download className="h-4 w-4" aria-hidden /> Xuất CSV
          </a>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
        >
          {error}
        </p>
      ) : null}

      {needBugs ? (
        <>
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {[
              { key: "", label: "Tổng bug", value: bugs?.counts.all },
              ...TICKET_STATUSES.map((s) => ({
                key: s as string,
                label: STATUS_LABEL[s],
                value: bugs?.counts[s],
              })),
            ].map((c) => {
              const active = status === c.key;
              return (
                <button
                  key={c.key || "all"}
                  type="button"
                  onClick={() => pickCard(c.key)}
                  className={`rounded-xl border bg-white px-4 py-3 text-left shadow-sm transition hover:border-wewin-navy/30 ${
                    active ? "border-wewin-navy" : "border-wewin-border"
                  }`}
                >
                  <span className="block text-xs font-semibold text-zinc-500">
                    {c.label}
                  </span>
                  <strong className="mt-1 block text-2xl font-bold tabular-nums text-zinc-900">
                    {c.value ?? "…"}
                  </strong>
                </button>
              );
            })}
          </section>

          <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-4 sm:px-5">
              <div>
                <h2 className="text-lg font-bold text-zinc-900">Bug Tickets</h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Theo tháng tiếp nhận · bấm ngày báo hoặc «Xem» để mở ticket
                </p>
                <ul
                  className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-600"
                  aria-label="Chú thích màu theo mức độ ưu tiên"
                >
                  {TICKET_PRIORITIES.map((priority) => (
                    <li key={priority} className="inline-flex items-center gap-1.5">
                      <span
                        className={`h-2.5 w-2.5 rounded-sm ${PRIORITY_SWATCH[priority]}`}
                        aria-hidden
                      />
                      {PRIORITY_LABEL[priority]}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-wewin-accent-blue-bg px-3 py-1 text-xs font-semibold text-wewin-navy">
                  {bugs ? `${bugs.total} ticket` : "…"}
                </span>
                {canReport && <button
                  type="button"
                  className={primaryBtn}
                  onClick={() => setDialog({ type: "bug-create" })}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Báo lỗi
                </button>}
              </div>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="bg-zinc-50 text-xs text-zinc-500">
                  <tr>
                    {[
                      "Ngày báo",
                      "Lỗi / Hệ thống",
                      "Team / Người báo",
                      "Ảnh lỗi",
                      "IT phụ trách",
                      "Trạng thái",
                      "Cập nhật",
                    ].map((h) => (
                      <th key={h} className="px-4 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {bugs?.items.map((b) => (
                    <tr
                      key={b.id}
                      className={`align-top ${PRIORITY_ROW_TONE[b.priority]}`}
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className="font-semibold text-wewin-accent-blue hover:underline"
                          onClick={() =>
                            setDialog({ type: "bug-detail", id: b.id })
                          }
                        >
                          {formatVnDate(b.createdAt)}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <strong className="text-zinc-900">{b.title}</strong>
                        <span className="mt-1 block text-xs text-zinc-600">
                          {b.system} · {PRIORITY_LABEL[b.priority]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {b.team}
                        <span className="mt-1 block text-xs text-zinc-500">
                          {b.reporterName} · {b.branch}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {b.hasPhoto ? (
                          <button
                            type="button"
                            className="block overflow-hidden rounded-md border border-wewin-border bg-zinc-50"
                            onClick={() =>
                              setDialog({ type: "bug-detail", id: b.id })
                            }
                            title="Xem ảnh chụp"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/tickets/bugs/${b.id}/attachment`}
                              alt="Ảnh lỗi"
                              loading="lazy"
                              className="h-14 w-20 object-cover"
                            />
                          </button>
                        ) : (
                          <span className="text-xs text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {b.owner || (
                          <span className="text-zinc-400">Chưa phân công</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill status={b.status} />
                      </td>
                      <td className="px-4 py-3">
                        {formatVnDate(b.updatedAt)}
                        <button
                          type="button"
                          className="mt-1 block text-xs font-semibold text-wewin-accent-blue hover:underline"
                          onClick={() =>
                            setDialog({ type: "bug-detail", id: b.id })
                          }
                        >
                          {canTriage ? "Xem / xử lý" : "Xem"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {bugs && bugs.items.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-zinc-500">
                  Không có ticket phù hợp.
                </p>
              ) : null}
              {!bugs && loading ? (
                <p className="px-4 py-10 text-center text-sm text-zinc-500">
                  Đang tải…
                </p>
              ) : null}
            </div>
            {bugs && totalPages > 1 ? (
              <footer className="flex items-center justify-between gap-2 border-t border-wewin-border px-4 py-3 text-xs text-zinc-600">
                <span>
                  Trang {bugs.page}/{totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={ghostBtn}
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Trước
                  </button>
                  <button
                    type="button"
                    className={ghostBtn}
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Sau
                  </button>
                </div>
              </footer>
            ) : null}
          </section>
        </>
      ) : null}

      {needFeatures ? (
        <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-4 sm:px-5">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">
                What&apos;s New – Thông báo tính năng mới
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                IT đăng một lần, toàn team xem tại đây.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-wewin-accent-blue-bg px-3 py-1 text-xs font-semibold text-wewin-navy">
                {features
                  ? `${features.total} cập nhật · ${features.unread} chưa đọc`
                  : "…"}
              </span>
              {canPost ? (
                <button
                  type="button"
                  className={primaryBtn}
                  onClick={() =>
                    setDialog({ type: "feature", feature: null })
                  }
                >
                  <Megaphone className="h-4 w-4" aria-hidden /> Thông báo
                  tính năng
                </button>
              ) : null}
            </div>
          </header>
          <div className="space-y-3 p-4 sm:p-5">
            {features?.items.map((f) => (
              <article
                key={f.id}
                className="rounded-xl border border-wewin-border/80 bg-zinc-50/60 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full bg-wewin-accent-blue-bg px-2.5 py-1 text-xs font-semibold text-wewin-navy">
                    {f.system} · {f.version || "Cập nhật"}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-zinc-500">
                    {f.read ? (
                      "Đã đọc"
                    ) : (
                      <>
                        <span className="h-2 w-2 rounded-full bg-amber-500" />
                        Chưa đọc
                      </>
                    )}{" "}
                    · {formatVnDate(f.createdAt)}
                  </span>
                </div>
                <h3 className="mt-2 text-base font-bold text-zinc-900">
                  {f.title}
                </h3>
                <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700">
                  {f.description}
                </p>
                {f.guide ? (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700">
                    <strong>Hướng dẫn:</strong> {f.guide}
                  </p>
                ) : null}
                {f.url ? (
                  <a
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-wewin-accent-blue hover:underline"
                  >
                    Xem hướng dẫn <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-zinc-500">
                    {f.authorName} · Áp dụng {formatVnDate(f.effectiveDate)} ·
                    Toàn team
                  </span>
                  <div className="flex gap-2">
                    {canEdit || canDelete ? (
                      <button
                        type="button"
                        className={ghostBtn}
                        onClick={() =>
                          setDialog({ type: "feature", feature: f })
                        }
                      >
                        {canEdit ? "Sửa" : "Xóa"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={ghostBtn}
                      onClick={() => void toggleRead(f)}
                    >
                      {f.read ? "Đánh dấu chưa đọc" : "Đã đọc"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
            {features && features.items.length === 0 ? (
              <p className="py-8 text-center text-sm text-zinc-500">
                Không có thông báo trong tháng.
              </p>
            ) : null}
            {!features && loading ? (
              <p className="py-8 text-center text-sm text-zinc-500">
                Đang tải…
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {tab === "archive" ? (
        <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
          <header className="border-b border-wewin-border px-4 py-4 sm:px-5">
            <h2 className="text-lg font-bold text-zinc-900">
              Lưu trữ theo tháng
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Chọn tháng để xem toàn bộ bug và thông báo.
            </p>
          </header>
          <ul className="divide-y divide-zinc-100">
            {archive?.map((m) => (
              <li
                key={m.month}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <strong className="text-sm text-zinc-900">
                  Tháng {m.month}
                </strong>
                <span className="text-sm text-zinc-600">
                  {m.bugs} bug · {m.features} tính năng
                </span>
                <button
                  type="button"
                  className={ghostBtn}
                  hidden={allowed.length === 1}
                  onClick={() => {
                    setMonth(m.month);
                    setTeam("");
                    setStatus("");
                    setSearchInput("");
                    setQ("");
                    setPage(1);
                    changeTab((allowed.find(key => key !== "archive") ?? "archive") as Tab);
                  }}
                >
                  Xem tháng
                </button>
              </li>
            ))}
          </ul>
          {archive && archive.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-zinc-500">
              Chưa có dữ liệu lưu trữ.
            </p>
          ) : null}
          {!archive && loading ? (
            <p className="px-4 py-10 text-center text-sm text-zinc-500">
              Đang tải…
            </p>
          ) : null}
        </section>
      ) : null}
      </div>

      {dialog.type === "bug-create" ? (
        <BugCreateDialog
          reporterName={reporterName}
          onClose={closeDialog}
          onSaved={() => {
            closeDialog();
            setMonth(vnCurrentMonth());
            setPage(1);
            reload();
          }}
        />
      ) : null}
      {dialog.type === "bug-detail" ? (
        <BugDetailDialog
          id={dialog.id}
          isAdmin={canTriage}
          onClose={closeDialog}
          onSaved={() => {
            closeDialog();
            reload();
          }}
        />
      ) : null}
      {dialog.type === "feature" && (dialog.feature ? canEdit || canDelete : canPost) ? (
        <FeatureDialog
          feature={dialog.feature}
          canSave={dialog.feature ? canEdit : canPost}
          canDelete={canDelete}
          onClose={closeDialog}
          onSaved={() => {
            closeDialog();
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
