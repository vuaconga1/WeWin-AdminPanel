"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  Download,
  ExternalLink,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Paperclip,
  Plus,
  Sparkles,
  Ticket,
} from "lucide-react";
import {
  BUG_PAGE_SIZE,
  PRIORITY_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  TICKET_STATUSES,
  TICKET_TEAMS,
  ticketErrorMessage,
  type TicketStatusValue,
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

type Tab = "all" | "bugs" | "features" | "archive";

const TABS: { id: Tab; label: string; Icon: typeof Ticket }[] = [
  { id: "all", label: "Tổng quan", Icon: LayoutDashboard },
  { id: "bugs", label: "Bug Tickets", Icon: Ticket },
  { id: "features", label: "Tính năng mới", Icon: Sparkles },
  { id: "archive", label: "Lưu trữ theo tháng", Icon: Archive },
];

type Props = { isAdmin: boolean; reporterName: string };

type DialogState =
  | { type: "none" }
  | { type: "bug-create" }
  | { type: "bug-detail"; id: string }
  | { type: "feature"; feature: FeatureItem | null };

export function TicketsApp({ isAdmin, reporterName }: Props) {
  const [tab, setTab] = useState<Tab>("all");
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

  const needBugs = tab === "all" || tab === "bugs";
  const needFeatures = tab === "all" || tab === "features";

  useEffect(() => {
    if (!needBugs && !needFeatures && tab !== "archive") return;
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    setLoading(true);
    setError(null);

    const tasks: Promise<void>[] = [];
    if (needBugs) {
      const p = new URLSearchParams(query);
      p.set("page", String(page));
      tasks.push(
        ticketFetch<BugList>(`/api/tickets/bugs?${p}`, { signal }).then(
          setBugs,
        ),
      );
    }
    if (needFeatures) {
      const p = new URLSearchParams();
      if (month) p.set("month", month);
      if (q) p.set("q", q);
      tasks.push(
        ticketFetch<FeatureList>(`/api/tickets/features?${p}`, {
          signal,
        }).then(setFeatures),
      );
    }
    if (tab === "archive") {
      tasks.push(
        ticketFetch<{ months: ArchiveMonth[] }>("/api/tickets/archive", {
          signal,
        }).then((r) => setArchive(r.months)),
      );
    }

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

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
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
    setTab("bugs");
  }

  const exportHref = `/api/tickets/export?${query}`;
  const totalPages = bugs ? Math.max(1, Math.ceil(bugs.total / BUG_PAGE_SIZE)) : 1;

  const heroTitle = {
    all: "IT Help Desk",
    bugs: "Bug Tickets",
    features: "Tính năng mới",
    archive: "Lưu trữ theo tháng",
  }[tab];
  const heroDesc = {
    all: "Quản lý lỗi phần mềm và thông báo tính năng mới cho toàn hệ thống WeWIN.",
    bugs: "Theo dõi ticket theo tháng tiếp nhận. Bấm mã ticket để xem và cập nhật.",
    features: "IT đăng một lần, toàn team xem tại đây.",
    archive: "Chọn tháng để xem toàn bộ bug và thông báo.",
  }[tab];

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-wewin-navy via-[#142852] to-wewin-navy-hover px-5 py-6 text-white sm:px-7 sm:py-8">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold-soft">
          WeWIN · IT Help Desk
        </p>
        <h1 className="mt-2 max-w-2xl text-2xl font-bold tracking-tight sm:text-3xl">
          {heroTitle}
        </h1>
        <p className="mt-2 max-w-xl text-sm text-white/80">{heroDesc}</p>
        <LifeBuoy
          className="pointer-events-none absolute right-8 top-1/2 hidden h-16 w-16 -translate-y-1/2 text-wewin-gold/40 sm:block"
          aria-hidden
        />
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Khu vực IT Help Desk"
          className="flex flex-wrap gap-2"
        >
          {TABS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? "bg-wewin-navy text-white"
                    : "border border-wewin-border bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <item.Icon className="h-4 w-4" aria-hidden />
                {item.label}
                {item.id === "features" && features && features.unread > 0 ? (
                  <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-wewin-navy">
                    {features.unread}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primaryBtn}
            onClick={() => setDialog({ type: "bug-create" })}
          >
            <Plus className="h-4 w-4" aria-hidden /> Báo lỗi
          </button>
          {isAdmin ? (
            <button
              type="button"
              className={ghostBtn}
              onClick={() => setDialog({ type: "feature", feature: null })}
            >
              <Megaphone className="h-4 w-4" aria-hidden /> Thông báo tính năng
            </button>
          ) : null}
        </div>
      </div>

      {tab !== "archive" ? (
        <div className="flex flex-wrap gap-2 rounded-xl border border-wewin-border bg-white p-3 shadow-sm">
          <input
            type="month"
            aria-label="Tháng"
            className={`${inputClass} !w-auto`}
            value={month}
            onChange={(e) => changeFilter(() => setMonth(e.target.value))}
          />
          {needBugs ? (
            <>
              <select
                aria-label="Team"
                className={`${inputClass} !w-auto`}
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
                className={`${inputClass} !w-auto`}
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
                  {c.key ? (
                    <span
                      className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        STATUS_TONE[c.key as TicketStatusValue]
                      }`}
                    >
                      Theo tháng
                    </span>
                  ) : (
                    <span className="mt-1 inline-block rounded-full bg-wewin-accent-blue-bg px-2 py-0.5 text-[10px] font-semibold text-wewin-navy">
                      Theo tháng
                    </span>
                  )}
                </button>
              );
            })}
          </section>

          <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-4 sm:px-5">
              <div>
                <h2 className="text-lg font-bold text-zinc-900">Bug Tickets</h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Theo tháng tiếp nhận · bấm mã ticket để xem và cập nhật
                </p>
              </div>
              <span className="rounded-full bg-wewin-accent-blue-bg px-3 py-1 text-xs font-semibold text-wewin-navy">
                {bugs ? `${bugs.total} ticket` : "…"}
              </span>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="bg-zinc-50 text-xs text-zinc-500">
                  <tr>
                    {[
                      "Mã / Ngày báo",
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
                    <tr key={b.id} className="align-top hover:bg-zinc-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className="font-semibold text-wewin-accent-blue hover:underline"
                          onClick={() =>
                            setDialog({ type: "bug-detail", id: b.id })
                          }
                        >
                          {b.code}
                        </button>
                        <span className="mt-1 block text-xs text-zinc-500">
                          {formatVnDate(b.createdAt)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <strong className="text-zinc-900">{b.title}</strong>
                        <span className="mt-1 block text-xs text-zinc-500">
                          {b.system} · {PRIORITY_LABEL[b.priority]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {b.team}
                        <span className="mt-1 block text-xs text-zinc-500">
                          {b.reporterName} · {b.branch}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600">
                        {b.hasPhoto ? (
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="h-3.5 w-3.5" aria-hidden /> Có
                            ảnh
                          </span>
                        ) : (
                          "—"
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
                          {isAdmin ? "Xem / xử lý" : "Xem"}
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
            <span className="rounded-full bg-wewin-accent-blue-bg px-3 py-1 text-xs font-semibold text-wewin-navy">
              {features
                ? `${features.total} cập nhật · ${features.unread} chưa đọc`
                : "…"}
            </span>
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
                    {isAdmin ? (
                      <button
                        type="button"
                        className={ghostBtn}
                        onClick={() =>
                          setDialog({ type: "feature", feature: f })
                        }
                      >
                        Sửa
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
                  onClick={() => {
                    setMonth(m.month);
                    setTeam("");
                    setStatus("");
                    setSearchInput("");
                    setQ("");
                    setPage(1);
                    setTab("all");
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
          isAdmin={isAdmin}
          onClose={closeDialog}
          onSaved={() => {
            closeDialog();
            reload();
          }}
        />
      ) : null}
      {dialog.type === "feature" && isAdmin ? (
        <FeatureDialog
          feature={dialog.feature}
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
