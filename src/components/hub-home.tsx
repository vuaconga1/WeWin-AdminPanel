"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  ClipboardList,
  ExternalLink,
  FolderOpen,
  LayoutGrid,
  Percent,
} from "lucide-react";
import { FastbotsChats } from "@/components/fastbots-chats";
import { PanelTopbar } from "@/components/panel-topbar";
import type {
  DashboardOverview,
  DashboardProductId,
} from "@/lib/aggregate-dashboard";
import { cachedFetch, peekCache } from "@/lib/client-cache";
import { CAMBRIDGE_PLACEMENT_ADMIN_HREF } from "@/lib/products";

const DASHBOARD_CACHE_KEY = "/api/dashboard";
const DASHBOARD_TTL_MS = 45_000;

type HubSection = "placement" | "chats" | "sale-pipeline" | "working-schedule";
type PlatformCategory = "exam" | "practice" | "games";

type PlatformDef = {
  id: string;
  title: string;
  desc: string;
  category: PlatformCategory;
  unit: string;
  href: string | null;
  adminHref: string | null;
  productId?: DashboardProductId;
  symbol: string;
  tone: string;
};

const PLATFORMS: PlatformDef[] = [
  {
    id: "ielts",
    title: "IELTS",
    desc: "Luyện thi & placement IELTS",
    category: "exam",
    unit: "Tài khoản",
    href: "https://ielts.wewin.edu.vn/",
    adminHref: "/p/ielts",
    productId: "ielts",
    symbol: "I",
    tone: "text-sky-700",
  },
  {
    id: "cambridge-placement",
    title: "Placement Test",
    desc: "Placement Test / Junior",
    category: "exam",
    unit: "Tài khoản",
    href: "https://cambridge-placement-test.vercel.app/",
    adminHref: CAMBRIDGE_PLACEMENT_ADMIN_HREF,
    productId: "cambridge",
    symbol: "P",
    tone: "text-violet-700",
  },
  {
    id: "exam",
    title: "Cambridge",
    desc: "Starters · Movers · Flyers · KET",
    category: "exam",
    unit: "Tài khoản",
    href: "https://exam.wewin.edu.vn/",
    adminHref: "/p/exam",
    productId: "exam",
    symbol: "C",
    tone: "text-indigo-700",
  },
  {
    id: "toeic",
    title: "TOEIC",
    desc: "Luyện thi TOEIC",
    category: "exam",
    unit: "Tài khoản",
    href: "https://toeic.wewin.edu.vn/",
    adminHref: "/p/toeic",
    productId: "toeic",
    symbol: "T",
    tone: "text-teal-700",
  },
  {
    id: "vstep",
    title: "VSTEP",
    desc: "Luyện thi VSTEP",
    category: "exam",
    unit: "Tài khoản",
    href: "https://vstep.wewin.edu.vn/",
    adminHref: "/p/vstep",
    productId: "vstep",
    symbol: "V",
    tone: "text-orange-700",
  },
  {
    id: "dailytalk",
    title: "DailyTalk",
    desc: "Luyện giao tiếp hằng ngày",
    category: "practice",
    unit: "HV / lead",
    href: "https://dailytalk.wewin.edu.vn/",
    adminHref: "/p/dailytalk",
    productId: "dailytalk",
    symbol: "D",
    tone: "text-pink-700",
  },
  {
    id: "chinese",
    title: "Chinese",
    desc: "Tiếng Trung",
    category: "practice",
    unit: "Tài khoản",
    href: "https://chinese.wewin.edu.vn/",
    adminHref: "/p/chinese",
    productId: "chinese",
    symbol: "中",
    tone: "text-rose-700",
  },
  {
    id: "gameslib",
    title: "Gameslib",
    desc: "Global Success · Lớp 1–9",
    category: "games",
    unit: "Tài khoản",
    href: "https://gameslib.wewin.edu.vn/",
    adminHref: null,
    symbol: "▦",
    tone: "text-sky-700",
  },
  {
    id: "games",
    title: "Games",
    desc: "Kids · Starters · Movers · Flyers",
    category: "games",
    unit: "Tài khoản",
    href: null,
    adminHref: null,
    symbol: "✦",
    tone: "text-teal-700",
  },
  {
    id: "storyland",
    title: "Storyland",
    desc: "Đọc hiểu & truyện song ngữ",
    category: "practice",
    unit: "Tài khoản",
    href: "https://exam.wewin.edu.vn/?screen=storyland",
    adminHref: null,
    symbol: "▤",
    tone: "text-amber-700",
  },
  {
    id: "elearning",
    title: "E-learning",
    desc: "Hệ thống học trực tuyến",
    category: "practice",
    unit: "Tài khoản",
    href: "https://elearning.wewin.edu.vn/",
    adminHref: null,
    symbol: "▣",
    tone: "text-indigo-700",
  },
];

const MATERIAL_URL =
  "https://wewin.edu.vn/all-material-for-wewin-education/";

const PRODUCT_BAR: Record<string, string> = {
  ielts: "bg-sky-500",
  cambridge: "bg-violet-500",
  exam: "bg-indigo-500",
  toeic: "bg-teal-500",
  vstep: "bg-orange-500",
  dailytalk: "bg-pink-500",
  chinese: "bg-rose-500",
};

const KPI_TONE = [
  "border-sky-200 bg-sky-50/70",
  "border-emerald-200 bg-emerald-50/70",
  "border-violet-200 bg-violet-50/70",
  "border-amber-200 bg-amber-50/70",
  "border-pink-200 bg-pink-50/70",
] as const;

function formatVnDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function percentOf(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function DistBar({
  label,
  value,
  total,
  tone,
  right,
}: {
  label: string;
  value: number;
  total: number;
  tone: string;
  right?: string;
}) {
  const pct = percentOf(value, total);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 font-semibold text-zinc-800">{label}</span>
        <span className="shrink-0 tabular-nums text-zinc-500">
          {right ?? (
            <>
              <strong className="text-zinc-900">{value}</strong>
              <span className="ml-1 text-xs">
                / {total} · {Math.round(pct)}%
              </span>
            </>
          )}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-100">
        <div
          className={`h-full rounded-full transition-all duration-500 ${tone}`}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
      </div>
    </div>
  );
}

const HOME_TABS: readonly HubSection[] = [
  "placement",
  "chats",
  "sale-pipeline",
  "working-schedule",
];

function parseHomeTab(
  value: string | null,
  canViewSalePipeline: boolean,
  salePipelineOnly = false,
): HubSection {
  if (salePipelineOnly) return "sale-pipeline";
  if (
    value &&
    (HOME_TABS as readonly string[]).includes(value) &&
    (value !== "sale-pipeline" || canViewSalePipeline)
  ) {
    return value as HubSection;
  }
  return "placement";
}

function displayCount(value: number | null | undefined): string {
  return value == null ? "—" : value.toLocaleString("vi-VN");
}

export function HubHome({
  canViewSalePipeline = true,
  salePipelineOnly = false,
}: {
  canViewSalePipeline?: boolean;
  /** ACCOUNTANT: only Sale Pipeline tab is available. */
  salePipelineOnly?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [section, setSection] = useState<HubSection>(() =>
    parseHomeTab(tabParam, canViewSalePipeline, salePipelineOnly),
  );
  const [platformQuery, setPlatformQuery] = useState("");
  const [platformCategory, setPlatformCategory] = useState<
    "all" | PlatformCategory
  >("all");
  const [detailId, setDetailId] = useState<string | null>(null);

  const changeSection = useCallback(
    (next: HubSection) => {
      setSection(next);
      window.history.replaceState(null, "", `${pathname}?tab=${next}`);
    },
    [pathname],
  );

  useEffect(() => {
    const next = parseHomeTab(tabParam, canViewSalePipeline, salePipelineOnly);
    if (next !== section) setSection(next);
    if (tabParam !== next) {
      window.history.replaceState(null, "", `${pathname}?tab=${next}`);
    }
  }, [tabParam, canViewSalePipeline, salePipelineOnly, section, pathname]);

  const [data, setData] = useState<DashboardOverview | null>(() =>
    peekCache<DashboardOverview>(DASHBOARD_CACHE_KEY),
  );
  const [loading, setLoading] = useState(() => !data);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(
    async (force = false) => {
      if (section !== "placement") return;
      if (!force) {
        const cached = peekCache<DashboardOverview>(DASHBOARD_CACHE_KEY);
        if (cached) {
          setData(cached);
          setError(null);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      setError(null);
      try {
        const body = await cachedFetch<DashboardOverview>(
          DASHBOARD_CACHE_KEY,
          async () => {
            const res = await fetch(DASHBOARD_CACHE_KEY, {
              cache: force ? "no-store" : "default",
            });
            const json = (await res.json().catch(() => null)) as
              | DashboardOverview
              | { code?: string; error?: string }
              | null;
            if (!res.ok) {
              throw new Error(
                (json as { code?: string } | null)?.code ||
                  (json as { error?: string } | null)?.error ||
                  "Không tải được dashboard.",
              );
            }
            return json as DashboardOverview;
          },
          DASHBOARD_TTL_MS,
          { force },
        );
        setData(body);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : "Không tải được dashboard.",
        );
        setData(null);
      } finally {
        setLoading(false);
      }
    },
    [section],
  );

  useEffect(() => {
    if (section !== "placement") return;
    void load(false);
  }, [load, section]);

  const productById = useMemo(() => {
    const map = new Map<string, { count: number; ok: boolean }>();
    for (const row of data?.byProduct ?? []) {
      map.set(row.id, { count: row.count, ok: row.ok });
    }
    return map;
  }, [data]);

  const platformRows = useMemo(() => {
    return PLATFORMS.map((p) => {
      const stats = p.productId ? productById.get(p.productId) : undefined;
      const count = stats ? stats.count : null;
      return { ...p, count, ok: stats?.ok ?? true };
    });
  }, [productById]);

  const filteredPlatforms = useMemo(() => {
    const q = platformQuery.trim().toLocaleLowerCase("vi");
    return platformRows.filter((p) => {
      if (platformCategory !== "all" && p.category !== platformCategory) {
        return false;
      }
      if (!q) return true;
      return `${p.title} ${p.desc} ${p.unit}`.toLocaleLowerCase("vi").includes(q);
    });
  }, [platformRows, platformQuery, platformCategory]);

  const accountRows = platformRows.filter((p) => p.count != null);
  const accountMax = Math.max(1, ...accountRows.map((p) => p.count || 0));
  const weekMax = Math.max(1, ...(data?.last7Days.map((d) => d.count) ?? [1]));
  const weekTotal = data?.last7Days.reduce((sum, d) => sum + d.count, 0) ?? 0;
  const weekPeak = data?.last7Days.reduce(
    (best, d) => (d.count >= best.count ? d : best),
    { key: "", label: "—", count: 0 },
  );

  const total = data?.stats.totalAttempts ?? 0;
  const todayCount = data?.stats.todayCount ?? 0;
  const scored = data?.stats.scoredCount ?? 0;
  const unscored = Math.max(0, total - scored);
  const bands = data?.stats.scoreBands ?? { high: 0, mid: 0, low: 0, na: 0 };
  const failedSources =
    data?.byProduct.filter((p) => !p.ok).map((p) => p.label) ?? [];
  const detail = platformRows.find((p) => p.id === detailId) ?? null;

  const tabs = salePipelineOnly
    ? [{ id: "sale-pipeline", label: "Sale Pipeline" }]
    : [
        { id: "placement", label: "Tổng quan" },
        { id: "chats", label: "Chat History" },
        ...(canViewSalePipeline
          ? [{ id: "sale-pipeline", label: "Sale Pipeline" }]
          : []),
        { id: "working-schedule", label: "Lịch làm việc" },
      ];

  const kpis = [
    {
      label: "Tổng lượt thi",
      value: displayCount(loading && !data ? null : total),
      hint: "Toàn hệ thống",
      Icon: ClipboardList,
    },
    {
      label: "Lượt thi hôm nay",
      value: displayCount(loading && !data ? null : todayCount),
      hint: data ? formatVnDate(data.generatedAt) : "Hôm nay",
      Icon: Activity,
    },
    {
      label: "Điểm trung bình",
      value:
        loading && !data
          ? "…"
          : data?.stats.avgPercent != null
            ? `${Math.round(data.stats.avgPercent)}%`
            : "—",
      hint: scored
        ? `${scored.toLocaleString("vi-VN")} lượt có điểm %`
        : "Chưa có điểm %",
      Icon: Percent,
    },
    {
      label: "Lượt thi có điểm %",
      value: displayCount(loading && !data ? null : scored),
      hint: `${unscored.toLocaleString("vi-VN")} lượt chưa có điểm %`,
      Icon: BarChart3,
    },
    {
      label: "Nhóm nền tảng theo dõi",
      value: String(PLATFORMS.length),
      hint: "Danh mục đề xuất · gồm 2 nhóm Games",
      Icon: LayoutGrid,
    },
  ];

  function exportCsv() {
    const rows = [
      ["Nền tảng", "Chương trình", "Số lượng", "Đơn vị"],
      ...filteredPlatforms.map((p) => [
        p.title,
        p.desc,
        p.count == null ? "" : String(p.count),
        p.unit,
      ]),
    ];
    const csv =
      "\ufeff" +
      rows
        .map((row) =>
          row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","),
        )
        .join("\r\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "WeWIN_platform_snapshot.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-white/70 shadow-[inset_-1px_0_0_rgb(37_64_160/0.06),0_8px_28px_rgb(13_27_62/0.06)]">
      <PanelTopbar
        kicker="Dashboard"
        ariaLabel="Khu vực Admin Panel"
        tabs={tabs}
        activeId={section}
        onChange={(id) => changeSection(id as HubSection)}
        refreshing={loading && section === "placement"}
        onRefresh={() => {
          if (section === "placement") void load(true);
          else setRefreshKey((key) => key + 1);
        }}
      />

      <div
        key={refreshKey}
        className="space-y-5 bg-[radial-gradient(120%_40%_at_0%_100%,rgb(212_175_55/0.1),transparent_70%),linear-gradient(180deg,rgb(255_255_255/0.92)_0%,rgb(236_241_255/0.9)_45%,rgb(214_223_249/0.88)_100%)] p-5 sm:p-6"
      >
        {section === "chats" ? <FastbotsChats hideHero /> : null}

        {canViewSalePipeline && section === "sale-pipeline" ? (
          <section className="overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm">
            <iframe
              title="Sale Pipeline WeWIN"
              src="/admin/sale-pipeline/view"
              referrerPolicy="no-referrer"
              className="block w-full border-0"
              style={{
                height: "calc(100dvh - 12.5rem)",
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
                height: "calc(100dvh - 12.5rem)",
                minHeight: 520,
              }}
            />
          </section>
        ) : null}

        {section === "placement" ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-wewin-navy sm:text-3xl">
                  Digital Learning Overview
                </h1>
                <p className="mt-1 text-sm text-zinc-500">
                  Hệ sinh thái học tập · Theo dõi sử dụng và kết quả toàn hệ
                  thống
                </p>
              </div>
              <span className="rounded-full bg-wewin-accent-blue-bg px-3 py-1 text-[11px] font-bold text-wewin-navy">
                Snapshot {data ? formatVnDate(data.generatedAt) : "—"}
              </span>
            </div>

            <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {kpis.map((m, index) => (
                <div
                  key={m.label}
                  className={`relative min-h-[110px] overflow-hidden rounded-xl border px-4 py-3 shadow-sm ${KPI_TONE[index]}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-600">
                      {m.label}
                    </span>
                    <m.Icon
                      className="h-4 w-4 shrink-0 text-wewin-navy/70"
                      aria-hidden
                    />
                  </div>
                  <strong className="mt-2 block text-3xl font-bold tabular-nums text-wewin-navy">
                    {m.value}
                  </strong>
                  <span className="mt-1 block text-[11px] text-zinc-500">
                    {m.hint}
                  </span>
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

            <section className="overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-3 sm:px-5">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Learning Platforms – Hệ sinh thái học tập
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Click từng nền tảng để xem chi tiết
                  </p>
                </div>
              </header>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap gap-2 rounded-xl border border-wewin-border bg-zinc-50/70 p-3">
                  <input
                    type="search"
                    value={platformQuery}
                    onChange={(e) => setPlatformQuery(e.target.value)}
                    placeholder="Tìm nền tảng, chương trình học…"
                    className="min-h-11 min-w-[160px] flex-1 rounded-lg border border-wewin-border bg-white px-3 text-sm text-zinc-900 outline-none focus:border-wewin-accent-blue"
                  />
                  <select
                    value={platformCategory}
                    onChange={(e) =>
                      setPlatformCategory(
                        e.target.value as "all" | PlatformCategory,
                      )
                    }
                    className="min-h-11 rounded-lg border border-wewin-border bg-white px-3 text-sm text-zinc-900"
                  >
                    <option value="all">Tất cả nhóm</option>
                    <option value="exam">Thi & luyện thi</option>
                    <option value="practice">Học & thực hành</option>
                    <option value="games">Games</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setPlatformQuery("");
                      setPlatformCategory("all");
                    }}
                    className="min-h-11 rounded-lg border border-wewin-border bg-white px-3 text-sm font-semibold text-wewin-navy hover:bg-zinc-50"
                  >
                    Xóa lọc
                  </button>
                </div>

                {filteredPlatforms.length ? (
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                    {filteredPlatforms.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setDetailId(p.id)}
                        className={`flex min-h-[145px] flex-col gap-1.5 rounded-xl border bg-white p-3.5 text-left shadow-sm transition hover:border-wewin-accent-blue hover:shadow-md ${
                          p.category === "games"
                            ? "border-sky-300 bg-sky-50/40"
                            : "border-wewin-border"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`grid h-9 w-9 place-items-center rounded-lg bg-wewin-accent-blue-bg text-sm font-bold ${p.tone}`}
                          >
                            {p.symbol}
                          </span>
                          {p.category === "games" ? (
                            <span className="rounded-full bg-wewin-accent-blue-bg px-2 py-0.5 text-[10px] font-bold text-wewin-navy">
                              Games
                            </span>
                          ) : null}
                        </div>
                        <strong className="text-sm text-zinc-900">
                          {p.title}
                        </strong>
                        <span className="line-clamp-2 text-[11px] text-zinc-500">
                          {p.desc}
                        </span>
                        <span
                          className={`mt-auto text-2xl font-bold tabular-nums ${p.tone}`}
                        >
                          {displayCount(p.count)}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {p.count == null
                            ? "Chưa có dữ liệu"
                            : !p.ok
                              ? "Lỗi nguồn"
                              : p.unit}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    Không tìm thấy nền tảng.
                  </p>
                )}
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="border-b border-wewin-border px-4 py-3 sm:px-5">
                  <h2 className="text-base font-bold text-zinc-900">
                    Tài khoản / HV / lead theo nền tảng
                  </h2>
                  <p className="text-xs text-zinc-500">
                    {accountRows.length} nguồn có số liệu
                  </p>
                </header>
                <div className="space-y-3 p-4 sm:p-5">
                  {loading && !data ? (
                    <p className="py-8 text-center text-sm text-zinc-500">
                      Đang tải…
                    </p>
                  ) : accountRows.length ? (
                    accountRows.map((p) => (
                      <div key={`acc-${p.id}`}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                          <span>
                            <strong className="text-zinc-900">{p.title}</strong>{" "}
                            <span className="text-xs text-zinc-500">
                              {p.unit}
                            </span>
                          </span>
                          <b className="tabular-nums text-wewin-navy">
                            {p.count}
                          </b>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-zinc-100">
                          <div
                            className={`h-full rounded-full ${PRODUCT_BAR[p.productId || ""] || "bg-wewin-navy"}`}
                            style={{
                              width: `${Math.round(((p.count || 0) / accountMax) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="py-8 text-center text-sm text-zinc-500">
                      Chưa có số liệu tài khoản.
                    </p>
                  )}
                  <p className="text-[11px] text-zinc-500">
                    Thanh biểu đồ so với giá trị lớn nhất; không phải tỷ trọng
                    người dùng duy nhất.
                  </p>
                </div>
              </section>

              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="border-b border-wewin-border px-4 py-3 sm:px-5">
                  <h2 className="text-base font-bold text-zinc-900">
                    Lượt làm bài 7 ngày gần nhất
                  </h2>
                </header>
                <div className="p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <p className="text-xs text-zinc-500">7 ngày gần nhất</p>
                      <p className="text-3xl font-bold tabular-nums text-wewin-navy">
                        {loading && !data
                          ? "…"
                          : weekTotal.toLocaleString("vi-VN")}
                      </p>
                      <p className="text-xs text-zinc-500">
                        Tổng lượt làm bài trong kỳ
                      </p>
                    </div>
                    {weekPeak && weekPeak.count > 0 ? (
                      <span className="rounded-full bg-wewin-accent-blue-bg px-2.5 py-1 text-[11px] font-bold text-wewin-navy">
                        Cao nhất {weekPeak.label}: {weekPeak.count}
                      </span>
                    ) : null}
                  </div>
                  {loading && !data ? (
                    <p className="py-8 text-center text-sm text-zinc-500">
                      Đang tải…
                    </p>
                  ) : (
                    <div className="flex h-40 items-end gap-2 border-b border-zinc-200 bg-[repeating-linear-gradient(to_top,transparent_0,transparent_31px,#e9eef5_32px)] px-1 pt-3">
                      {(data?.last7Days ?? []).map((day) => {
                        const height = Math.max(
                          4,
                          Math.round((day.count / weekMax) * 120),
                        );
                        return (
                          <div
                            key={day.key}
                            className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
                          >
                            <span className="text-[10px] font-semibold tabular-nums text-zinc-600">
                              {day.count}
                            </span>
                            <div
                              className="w-full max-w-9 rounded-t-md bg-gradient-to-t from-wewin-navy to-wewin-accent-blue"
                              style={{ height }}
                              title={`${day.label}: ${day.count}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-2 flex gap-2 px-1">
                    {(data?.last7Days ?? []).map((day) => (
                      <span
                        key={`lbl-${day.key}`}
                        className="min-w-0 flex-1 text-center text-[11px] text-zinc-500"
                      >
                        {day.label}
                      </span>
                    ))}
                  </div>
                </div>
              </section>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="border-b border-wewin-border px-4 py-3 sm:px-5">
                  <h2 className="text-base font-bold text-zinc-900">
                    Phân tích kết quả kiểm tra
                  </h2>
                </header>
                <div className="space-y-4 p-4 sm:p-5">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="text-xs text-zinc-500">Điểm trung bình</p>
                      <p className="text-4xl font-bold tabular-nums text-wewin-navy">
                        {loading && !data
                          ? "…"
                          : data?.stats.avgPercent != null
                            ? `${Math.round(data.stats.avgPercent)}%`
                            : "—"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-zinc-500">Có điểm phần trăm</p>
                      <p className="text-2xl font-bold tabular-nums text-zinc-900">
                        {scored.toLocaleString("vi-VN")} /{" "}
                        {total.toLocaleString("vi-VN")}
                      </p>
                    </div>
                  </div>
                  <DistBar
                    label="≥70%"
                    value={bands.high}
                    total={scored || 1}
                    tone="bg-emerald-500"
                  />
                  <DistBar
                    label="40–69%"
                    value={bands.mid}
                    total={scored || 1}
                    tone="bg-amber-500"
                  />
                  <DistBar
                    label="<40%"
                    value={bands.low}
                    total={scored || 1}
                    tone="bg-rose-400"
                  />
                  <p className="text-[11px] text-zinc-500">
                    Tỷ lệ tính trên các lượt có điểm phần trăm. Lượt chưa có
                    điểm % không đưa vào các nhóm điểm.
                  </p>
                </div>
              </section>

              <section className="rounded-xl border border-wewin-border bg-white shadow-sm">
                <header className="border-b border-wewin-border px-4 py-3 sm:px-5">
                  <h2 className="text-base font-bold text-zinc-900">
                    Theo dõi & tài nguyên
                  </h2>
                </header>
                <div className="space-y-3 p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <b className="text-zinc-800">Lượt thi chưa có điểm %</b>
                    <strong className="tabular-nums text-amber-700">
                      {unscored.toLocaleString("vi-VN")}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <b className="text-zinc-800">
                      Học viên / lượt thi dưới 60%
                    </b>
                    <strong className="text-zinc-500">Chưa có dữ liệu</strong>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <b className="text-zinc-800">
                      Gameslib / Games – lượt chơi
                    </b>
                    <strong className="text-zinc-500">Chưa có dữ liệu</strong>
                  </div>
                  <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-100 text-amber-800">
                          <FolderOpen className="h-4 w-4" aria-hidden />
                        </span>
                        <div>
                          <b className="text-sm text-zinc-900">
                            Teaching Resource
                          </b>
                          <p className="mt-1 text-xs text-zinc-600">
                            Giáo trình, học liệu và tài liệu theo chương trình
                            dành cho giáo viên.
                          </p>
                        </div>
                      </div>
                      <a
                        href={MATERIAL_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                      >
                        Mở trang Material
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </a>
                    </div>
                  </div>
                </div>
              </section>
            </div>

            <section className="overflow-hidden rounded-xl border border-wewin-border bg-white shadow-sm">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-wewin-border px-4 py-3 sm:px-5">
                <h2 className="text-base font-bold text-zinc-900">
                  Chi tiết theo nền tảng
                </h2>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="rounded-lg border border-wewin-border bg-white px-3 py-2 text-xs font-semibold text-wewin-navy hover:bg-zinc-50"
                >
                  ↓ Xuất CSV
                </button>
              </header>
              <div className="overflow-auto">
                <table className="min-w-[690px] w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-zinc-50 text-[11px] uppercase tracking-wide text-zinc-500">
                      <th className="px-4 py-3 font-bold">Nền tảng</th>
                      <th className="px-4 py-3 font-bold">Chương trình</th>
                      <th className="px-4 py-3 font-bold">
                        Tài khoản / HV / lead
                      </th>
                      <th className="px-4 py-3 font-bold">Lượt hoạt động</th>
                      <th className="px-4 py-3 font-bold">Điểm TB</th>
                      <th className="px-4 py-3 font-bold">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPlatforms.map((p) => (
                      <tr
                        key={`row-${p.id}`}
                        className="border-t border-zinc-100 hover:bg-zinc-50/80"
                      >
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setDetailId(p.id)}
                            className="font-semibold text-wewin-navy hover:underline"
                          >
                            {p.title}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-zinc-600">{p.desc}</td>
                        <td className="px-4 py-3 tabular-nums text-zinc-800">
                          {displayCount(p.count)}
                          {p.count != null ? ` · ${p.unit}` : ""}
                        </td>
                        <td className="px-4 py-3 text-zinc-500">—</td>
                        <td className="px-4 py-3 text-zinc-500">—</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setDetailId(p.id)}
                            className="rounded-lg border border-wewin-border bg-white px-2.5 py-1.5 text-xs font-semibold text-wewin-navy hover:bg-zinc-50"
                          >
                            Xem chi tiết
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Dấu — nghĩa là chưa có dữ liệu, không phải 0. Các tài khoản khác
              nền tảng có thể trùng nhau; không cộng thành số người duy nhất.
            </p>

            {detail ? (
              <div
                className="fixed inset-0 z-50 grid place-items-center bg-wewin-navy/50 p-4"
                role="presentation"
                onClick={() => setDetailId(null)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="platform-detail-title"
                  className="w-full max-w-lg rounded-2xl border border-wewin-border bg-white p-5 shadow-xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3
                        id="platform-detail-title"
                        className="text-xl font-bold text-wewin-navy"
                      >
                        {detail.title}
                      </h3>
                      <p className="mt-1 text-sm text-zinc-500">
                        {detail.desc}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetailId(null)}
                      className="rounded-lg border border-wewin-border px-2.5 py-1 text-sm font-semibold text-zinc-600 hover:bg-zinc-50"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <b>{detail.unit}</b>
                      <strong className="tabular-nums">
                        {displayCount(detail.count)}
                      </strong>
                    </div>
                    <div className="flex justify-between gap-3">
                      <b>Lượt hoạt động / lượt chơi</b>
                      <strong>—</strong>
                    </div>
                    <div className="flex justify-between gap-3">
                      <b>Điểm trung bình</b>
                      <strong>—</strong>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {detail.href ? (
                      <a
                        href={detail.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-wewin-navy px-3 py-2 text-xs font-semibold text-white hover:bg-wewin-navy-hover"
                      >
                        Mở nền tảng
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </a>
                    ) : null}
                    {detail.adminHref ? (
                      <Link
                        href={detail.adminHref}
                        className="inline-flex items-center gap-1 rounded-lg border border-wewin-border bg-white px-3 py-2 text-xs font-semibold text-wewin-navy hover:bg-zinc-50"
                      >
                        Mở trang admin
                      </Link>
                    ) : null}
                  </div>
                  <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Chi tiết lịch sử truy cập, lượt chơi và điểm số theo nền
                    tảng cần kết nối API thực tế khi có.
                  </p>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
