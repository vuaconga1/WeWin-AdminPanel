"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  ClipboardList,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  GraduationCap,
  Headphones,
  LayoutDashboard,
  MessageSquare,
  Monitor,
  Percent,
  Radio,
  CalendarClock,
  TrendingUp,
} from "lucide-react";
import { FastbotsChats } from "@/components/fastbots-chats";
import type { DashboardOverview } from "@/lib/aggregate-dashboard";

type HubSection = "placement" | "chats" | "sale-pipeline" | "working-schedule";

const PLATFORMS = [
  {
    title: "IELTS",
    desc: "Luyện thi & placement IELTS",
    href: "https://ielts.wewin.edu.vn/",
    Icon: Headphones,
  },
  {
    title: "Cambridge Placement",
    desc: "Placement Cambridge / Junior",
    href: "https://cambridge-placement-test.vercel.app/",
    Icon: GraduationCap,
  },
  {
    title: "Games Library",
    desc: "Trò chơi học tập",
    href: "https://gameslib.wewin.edu.vn/",
    Icon: Gamepad2,
  },
  {
    title: "Storyland",
    desc: "Đọc hiểu & story",
    href: "https://exam.wewin.edu.vn/?screen=storyland",
    Icon: BookOpen,
  },
  {
    title: "E-learning",
    desc: "Hệ thống học trực tuyến",
    href: "https://elearning.wewin.edu.vn/",
    Icon: Monitor,
  },
] as const;

const MATERIAL_URL =
  "https://wewin.edu.vn/all-material-for-wewin-education/";

const PRODUCT_SHORTCUTS = [
  { id: "ielts", label: "IELTS", href: "/p/ielts" },
  { id: "cambridge", label: "Cambridge", href: "/p/cambridge" },
  { id: "exam", label: "Exam", href: "/p/exam" },
  { id: "toeic", label: "TOEIC", href: "/p/toeic" },
  { id: "vstep", label: "VSTEP", href: "/p/vstep" },
  { id: "dailytalk", label: "DailyTalk", href: "/p/dailytalk" },
  { id: "chinese", label: "Chinese", href: "/p/chinese" },
] as const;

const PRODUCT_TONE: Record<string, string> = {
  ielts: "bg-sky-500",
  cambridge: "bg-violet-500",
  exam: "bg-indigo-500",
  toeic: "bg-teal-500",
  vstep: "bg-orange-500",
  dailytalk: "bg-pink-500",
  chinese: "bg-rose-500",
};

function formatVnDateTime(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: "—", time: "" };
  const date = d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const time = d.toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return { date, time };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts
    .slice(-2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

function percentOf(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

function DistBar({
  label,
  value,
  total,
  tone,
  hint,
}: {
  label: string;
  value: number;
  total: number;
  tone: string;
  hint?: string;
}) {
  const pct = percentOf(value, total);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 font-medium text-zinc-700">
          {label}
          {hint ? (
            <span className="ml-1 text-[10px] font-normal text-zinc-400">
              {hint}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 tabular-nums text-zinc-500">
          <strong className="text-zinc-900">{value}</strong>
          <span className="ml-1 text-xs">({pct}%)</span>
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-zinc-100">
        <div
          className={`h-full rounded-full transition-all duration-500 ${tone}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function HubHome() {
  const [section, setSection] = useState<HubSection>("placement");
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (section !== "placement") return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      const body = (await res.json().catch(() => null)) as
        | DashboardOverview
        | { code?: string; error?: string }
        | null;
      if (!res.ok) {
        setError(
          (body as { code?: string } | null)?.code ||
            (body as { error?: string } | null)?.error ||
            "Không tải được dashboard.",
        );
        setData(null);
        return;
      }
      setData(body as DashboardOverview);
    } catch {
      setError("Không tải được dashboard.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    if (section !== "placement") return;
    void load();
  }, [load, section]);

  const total = data?.stats.totalAttempts ?? 0;
  const ntl = data?.stats.byBranch.NTL ?? 0;
  const xvnt = data?.stats.byBranch.XVNT ?? 0;
  const todayCount = data?.stats.todayCount ?? 0;
  const attemptProducts =
    data?.byProduct.filter((p) => p.kind === "attempts") ?? [];
  const productScale = Math.max(
    1,
    ...(data?.byProduct.map((p) => p.count) ?? [1]),
  );
  const chartMax = Math.max(1, ...attemptProducts.map((p) => p.count));
  const weekMax = Math.max(1, ...(data?.last7Days.map((d) => d.count) ?? [1]));
  const failedSources =
    data?.byProduct.filter((p) => !p.ok).map((p) => p.label) ?? [];

  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-wewin-navy via-[#142852] to-wewin-navy-hover px-5 py-6 text-white sm:px-7 sm:py-8">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold-soft">
          WeWIN · NTL & XVNT
        </p>
        <h1 className="mt-2 max-w-2xl text-2xl font-bold tracking-tight sm:text-3xl">
          {section === "chats"
            ? "Chat History · Fastbots"
            : section === "sale-pipeline"
              ? "Sale Pipeline"
              : section === "working-schedule"
                ? "Lịch làm việc"
                : "Dashboard tổng quan"}
        </h1>
        <p className="mt-2 max-w-xl text-sm text-white/80">
          {section === "chats"
            ? "Hội thoại chatbot AI trên website (webhook Fastbots). Chi tiết đầy đủ vẫn trên Fastbots."
            : section === "sale-pipeline"
              ? "Tổng quan doanh thu và lead theo cơ sở NTL & XVNT. Mặc định mở Tổng quan."
              : section === "working-schedule"
                ? "Lịch ca theo tuần của nhân viên, đồng bộ từ WEWIN MANAGEMENT."
                : "Tổng hợp IELTS, Cambridge, Exam, TOEIC, VSTEP, DailyTalk và Chinese trên một màn hình."}
        </p>
        {section === "chats" ? (
          <MessageSquare
            className="pointer-events-none absolute right-8 top-1/2 hidden h-16 w-16 -translate-y-1/2 text-wewin-gold/40 sm:block"
            aria-hidden
          />
        ) : section === "sale-pipeline" ? (
          <TrendingUp
            className="pointer-events-none absolute right-8 top-1/2 hidden h-16 w-16 -translate-y-1/2 text-wewin-gold/40 sm:block"
            aria-hidden
          />
        ) : section === "working-schedule" ? (
          <CalendarClock
            className="pointer-events-none absolute right-8 top-1/2 hidden h-16 w-16 -translate-y-1/2 text-wewin-gold/40 sm:block"
            aria-hidden
          />
        ) : (
          <LayoutDashboard
            className="pointer-events-none absolute right-8 top-1/2 hidden h-16 w-16 -translate-y-1/2 text-wewin-gold/40 sm:block"
            aria-hidden
          />
        )}
      </section>

      <div
        role="tablist"
        aria-label="Khu vực Admin Panel"
        className="flex flex-wrap gap-2"
      >
        {(
          [
            {
              id: "placement" as const,
              label: "Tổng quan",
              Icon: LayoutDashboard,
            },
            {
              id: "chats" as const,
              label: "Chat History",
              Icon: MessageSquare,
            },
            {
              id: "sale-pipeline" as const,
              label: "Sale Pipeline",
              Icon: TrendingUp,
            },
            {
              id: "working-schedule" as const,
              label: "Lịch làm việc",
              Icon: CalendarClock,
            },
          ] as const
        ).map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(tab.id)}
              className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                active
                  ? "bg-wewin-navy text-white"
                  : "border border-wewin-border bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <tab.Icon className="h-4 w-4" aria-hidden />
              {tab.label}
            </button>
          );
        })}
      </div>

      {section === "chats" ? <FastbotsChats hideHero /> : null}

      {section === "sale-pipeline" ? (
        <section className="overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm">
          <iframe
            title="Sale Pipeline WeWIN"
            src="/admin/sale-pipeline/view"
            referrerPolicy="no-referrer"
            className="block w-full border-0"
            style={{
              height: "calc(100dvh - 220px)",
              minHeight: 520,
            }}
          />
        </section>
      ) : null}

      {section === "working-schedule" ? (
        <section className="overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm">
          <iframe
            title="Lịch làm việc WeWIN"
            src="/admin/working-schedule/view"
            referrerPolicy="no-referrer"
            className="block w-full border-0"
            style={{
              height: "calc(100dvh - 220px)",
              minHeight: 520,
            }}
          />
        </section>
      ) : null}

      {section === "placement" ? (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Tổng lượt thi",
                value: total,
                Icon: ClipboardList,
              },
              {
                label: "Hôm nay",
                value: todayCount,
                Icon: Activity,
              },
              {
                label: "Lượt có cơ sở NTL",
                value: ntl,
                Icon: Building2,
              },
              {
                label: "Nguồn đang OK",
                value: data
                  ? `${data.stats.sourcesOk}/${data.stats.sourcesTotal}`
                  : "—",
                Icon: Radio,
              },
            ].map((m) => (
              <div
                key={m.label}
                className="flex min-h-[72px] items-center gap-3 rounded-xl border border-wewin-border bg-white px-4 py-3 shadow-sm"
              >
                <div className="grid h-10 w-10 place-items-center rounded-lg bg-wewin-accent-blue-bg text-wewin-navy">
                  <m.Icon className="h-5 w-5" aria-hidden />
                </div>
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-zinc-500">
                    {m.label}
                  </span>
                  <strong className="block text-2xl font-bold tabular-nums text-zinc-900">
                    {loading && !data ? "…" : m.value}
                  </strong>
                </div>
              </div>
            ))}
          </section>

          {failedSources.length ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Không lấy được dữ liệu từ: {failedSources.join(", ")}. Các nguồn
              còn lại vẫn hiển thị bình thường.
            </div>
          ) : null}

          {error ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
            <div className="min-w-0 space-y-4">
              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-wewin-border px-4 py-4 sm:px-5">
                  <div>
                    <h2 className="text-lg font-bold text-zinc-900">
                      Tổng quan toàn hệ thống
                    </h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Gộp 7 sản phẩm Admin · lượt gần nhất mỗi nguồn
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="rounded-lg bg-wewin-navy px-3 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover"
                  >
                    Làm mới
                  </button>
                </header>

                <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2 sm:p-5">
                  <div className="rounded-xl border border-wewin-border/80 bg-zinc-50/60 p-4 lg:col-span-2">
                    <div className="mb-3 flex items-center gap-2 text-wewin-navy">
                      <BarChart3 className="h-4 w-4" aria-hidden />
                      <h3 className="text-sm font-bold">Theo sản phẩm</h3>
                    </div>
                    {loading && !data ? (
                      <p className="py-6 text-center text-sm text-zinc-500">
                        Đang tải…
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {(data?.byProduct ?? []).map((p) => (
                          <DistBar
                            key={p.id}
                            label={p.label}
                            value={p.count}
                            total={productScale}
                            tone={PRODUCT_TONE[p.id] || "bg-wewin-navy"}
                            hint={
                              p.kind === "learners"
                                ? "HV/lead"
                                : p.ok
                                  ? undefined
                                  : "lỗi"
                            }
                          />
                        ))}
                      </div>
                    )}
                    {!loading && data ? (
                      <div className="mt-4 flex h-28 items-end gap-1.5 sm:gap-2">
                        {attemptProducts.map((p) => {
                          const height = Math.max(
                            8,
                            Math.round((p.count / chartMax) * 100),
                          );
                          return (
                            <div
                              key={`bar-${p.id}`}
                              className="flex min-w-0 flex-1 flex-col items-center gap-1"
                            >
                              <span className="text-[10px] font-semibold tabular-nums text-zinc-600">
                                {p.count || ""}
                              </span>
                              <div className="flex h-20 w-full items-end justify-center">
                                <div
                                  className={`w-full max-w-[36px] rounded-t-md ${PRODUCT_TONE[p.id] || "bg-wewin-navy"}`}
                                  style={{ height: `${height}%` }}
                                  title={`${p.label}: ${p.count}`}
                                />
                              </div>
                              <span className="truncate text-[10px] font-medium text-zinc-500">
                                {p.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  <div className="rounded-xl border border-wewin-border/80 bg-zinc-50/60 p-4">
                    <div className="mb-3 flex items-center gap-2 text-wewin-navy">
                      <Building2 className="h-4 w-4" aria-hidden />
                      <h3 className="text-sm font-bold">Theo cơ sở</h3>
                    </div>
                    <p className="mb-3 text-[11px] text-zinc-500">
                      Từ các lượt có gắn NTL / XVNT (chủ yếu Placement & Chinese)
                    </p>
                    <div className="space-y-3">
                      <DistBar
                        label="NTL"
                        value={loading && !data ? 0 : ntl}
                        total={ntl + xvnt || 1}
                        tone="bg-emerald-500"
                      />
                      <DistBar
                        label="XVNT"
                        value={loading && !data ? 0 : xvnt}
                        total={ntl + xvnt || 1}
                        tone="bg-amber-500"
                      />
                    </div>
                    {data?.stats.dailyTalk ? (
                      <div className="mt-4 grid grid-cols-2 gap-2 border-t border-wewin-border/70 pt-3">
                        <div>
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                            DailyTalk active
                          </span>
                          <strong className="text-lg tabular-nums text-zinc-900">
                            {data.stats.dailyTalk.active}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                            Cần hỗ trợ
                          </span>
                          <strong className="text-lg tabular-nums text-zinc-900">
                            {data.stats.dailyTalk.support}
                          </strong>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div className="rounded-xl border border-wewin-border/80 bg-zinc-50/60 p-4">
                    <div className="mb-3 flex items-center gap-2 text-wewin-navy">
                      <Percent className="h-4 w-4" aria-hidden />
                      <h3 className="text-sm font-bold">Điểm trung bình</h3>
                    </div>
                    <p className="text-3xl font-bold tabular-nums text-zinc-900">
                      {loading && !data
                        ? "…"
                        : data?.stats.avgPercent != null
                          ? `${Math.round(data.stats.avgPercent)}%`
                          : "—"}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {data?.stats.scoredCount
                        ? `Trên ${data.stats.scoredCount} lượt có điểm %`
                        : "Chưa có điểm phần trăm"}
                    </p>
                    <div className="mt-4 space-y-2">
                      <DistBar
                        label="≥ 70%"
                        value={data?.stats.scoreBands.high ?? 0}
                        total={total || 1}
                        tone="bg-emerald-500"
                      />
                      <DistBar
                        label="40–69%"
                        value={data?.stats.scoreBands.mid ?? 0}
                        total={total || 1}
                        tone="bg-amber-500"
                      />
                      <DistBar
                        label="< 40%"
                        value={data?.stats.scoreBands.low ?? 0}
                        total={total || 1}
                        tone="bg-rose-400"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-wewin-border/80 bg-zinc-50/60 p-4 lg:col-span-2">
                    <div className="mb-3 flex items-center gap-2 text-wewin-navy">
                      <Activity className="h-4 w-4" aria-hidden />
                      <h3 className="text-sm font-bold">7 ngày gần đây</h3>
                    </div>
                    {loading && !data ? (
                      <p className="py-8 text-center text-sm text-zinc-500">
                        Đang tải…
                      </p>
                    ) : (
                      <div className="flex h-36 items-end gap-2">
                        {(data?.last7Days ?? []).map((day) => {
                          const height = Math.max(
                            6,
                            Math.round((day.count / weekMax) * 100),
                          );
                          return (
                            <div
                              key={day.key}
                              className="flex min-w-0 flex-1 flex-col items-center gap-1"
                            >
                              <span className="text-[10px] font-semibold tabular-nums text-zinc-600">
                                {day.count || ""}
                              </span>
                              <div className="flex h-24 w-full items-end justify-center">
                                <div
                                  className="w-full max-w-[28px] rounded-t-md bg-gradient-to-t from-wewin-navy to-wewin-accent-blue"
                                  style={{ height: `${height}%` }}
                                  title={`${day.label}: ${day.count}`}
                                />
                              </div>
                              <span className="text-[10px] font-medium text-zinc-500">
                                {day.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-4 sm:px-5">
                  <div>
                    <h2 className="text-lg font-bold text-zinc-900">
                      Hoạt động gần đây
                    </h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Trộn mọi sản phẩm · giờ Việt Nam (UTC+7)
                    </p>
                  </div>
                </header>

                <ul className="divide-y divide-zinc-100">
                  {loading && !data ? (
                    <li className="px-4 py-10 text-center text-sm text-zinc-500">
                      Đang tải…
                    </li>
                  ) : !data?.recent.length ? (
                    <li className="px-4 py-10 text-center text-sm text-zinc-500">
                      Chưa có hoạt động để hiển thị.
                    </li>
                  ) : (
                    data.recent.map((row) => {
                      const { date, time } = formatVnDateTime(row.finishedAt);
                      return (
                        <li
                          key={row.id}
                          className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-zinc-50/80 sm:px-5"
                        >
                          <span
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-[10px] font-bold text-emerald-800"
                            aria-hidden
                          >
                            {initials(row.studentName)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="truncate text-sm text-zinc-900">
                                {row.studentName}
                              </strong>
                              {row.branch ? (
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    row.branch === "XVNT"
                                      ? "bg-violet-50 text-violet-800"
                                      : "bg-sky-50 text-sky-800"
                                  }`}
                                >
                                  {row.branch}
                                </span>
                              ) : null}
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-zinc-600">
                                {row.productLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-zinc-500">
                              {row.title}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm font-bold tabular-nums text-emerald-800">
                              {row.scoreText}
                              {row.scorePercent != null ? (
                                <span className="ml-1 text-xs font-medium text-zinc-500">
                                  ({Math.round(row.scorePercent)}%)
                                </span>
                              ) : null}
                            </p>
                            <p className="text-[11px] text-zinc-500">
                              {date} · {time}
                            </p>
                          </div>
                          {row.detailUrl ? (
                            <a
                              href={row.detailUrl}
                              target={
                                row.detailUrl.startsWith("/")
                                  ? undefined
                                  : "_blank"
                              }
                              rel={
                                row.detailUrl.startsWith("/")
                                  ? undefined
                                  : "noopener noreferrer"
                              }
                              className="inline-flex items-center gap-1 text-xs font-semibold text-wewin-navy hover:underline"
                            >
                              Xem
                              <ExternalLink className="h-3 w-3" aria-hidden />
                            </a>
                          ) : (
                            <Link
                              href={row.adminHref}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-wewin-navy hover:underline"
                            >
                              Mở
                              <ArrowRight className="h-3 w-3" aria-hidden />
                            </Link>
                          )}
                        </li>
                      );
                    })
                  )}
                </ul>
              </section>

              <section className="rounded-xl border border-wewin-border bg-white p-4 shadow-sm sm:p-5">
                <h2 className="text-base font-bold text-zinc-900">
                  Truy cập nhanh Admin sản phẩm
                </h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Mở danh sách / quản trị theo từng web
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {PRODUCT_SHORTCUTS.map((item) => {
                    const stat = data?.byProduct.find((p) => p.id === item.id);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        className="group rounded-lg border border-wewin-border px-3 py-2.5 transition hover:border-wewin-navy/30 hover:bg-wewin-accent-blue-bg/40"
                      >
                        <strong className="block text-sm text-zinc-900 group-hover:text-wewin-navy">
                          {item.label}
                        </strong>
                        <span className="block text-[11px] text-zinc-500">
                          {stat
                            ? `${stat.count}${stat.ok ? "" : " · lỗi nguồn"}`
                            : "Mở admin"}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            </div>

            <aside className="space-y-4">
              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="px-4 py-3">
                  <h2 className="text-base font-bold text-zinc-900">
                    Trang học tập
                  </h2>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    Các nền tảng của WeWIN
                  </p>
                </header>
                <div className="px-2 pb-3">
                  {PLATFORMS.map(({ title, desc, href, Icon }) => (
                    <a
                      key={href}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-zinc-50"
                    >
                      <span className="grid h-8 w-8 place-items-center rounded-md bg-wewin-accent-blue-bg text-wewin-navy">
                        <Icon className="h-4 w-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <strong className="block text-xs text-zinc-900">
                          {title}
                        </strong>
                        <span className="block text-[10px] text-zinc-500">
                          {desc}
                        </span>
                      </span>
                      <ExternalLink
                        className="h-3.5 w-3.5 shrink-0 text-zinc-400"
                        aria-hidden
                      />
                    </a>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm">
                <div className="mb-2 grid h-9 w-9 place-items-center rounded-lg bg-amber-100 text-amber-800">
                  <FolderOpen className="h-4 w-4" aria-hidden />
                </div>
                <h2 className="text-base font-bold text-zinc-900">
                  Teaching Resource
                </h2>
                <p className="mt-1 text-xs text-zinc-600">
                  Giáo trình và tài liệu theo chương trình dành cho giáo viên.
                </p>
                <a
                  href={MATERIAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                >
                  Mở trang Material
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              </section>
            </aside>
          </div>
        </>
      ) : null}
    </div>
  );
}
