import { prisma } from "@/lib/db";
import { aggregatePlacement } from "@/lib/aggregate-placement";
import { fetchDailyTalkAdmin } from "@/lib/dailytalk-admin";
import { fetchExamAttempts } from "@/lib/exam-attempts";
import { fetchToeicAttempts } from "@/lib/toeic-attempts";
import { fetchVstepAttempts } from "@/lib/vstep-attempts";
import {
  CAMBRIDGE_PLACEMENT_ADMIN_HREF,
  type ProductId,
} from "@/lib/products";

export type DashboardProductId = ProductId;

export type DashboardActivityItem = {
  id: string;
  product: DashboardProductId;
  productLabel: string;
  studentName: string;
  title: string;
  finishedAt: string;
  scoreText: string;
  scorePercent: number | null;
  branch: "NTL" | "XVNT" | null;
  detailUrl: string;
  adminHref: string;
};

export type DashboardProductStat = {
  id: DashboardProductId;
  label: string;
  count: number;
  ok: boolean;
  error?: string;
  /** Unique learners/users for product chart (not attempt totals). */
  kind: "users";
};

export type DashboardOverview = {
  generatedAt: string;
  stats: {
    totalAttempts: number;
    todayCount: number;
    byBranch: { NTL: number; XVNT: number };
    avgPercent: number | null;
    scoredCount: number;
    scoreBands: { high: number; mid: number; low: number; na: number };
    dailyTalk: {
      leads: number;
      active: number;
      paused: number;
      support: number;
    } | null;
    sourcesOk: number;
    sourcesTotal: number;
  };
  byProduct: DashboardProductStat[];
  last7Days: Array<{ key: string; label: string; count: number }>;
  recent: DashboardActivityItem[];
};

const PRODUCT_META: Record<
  DashboardProductId,
  { label: string; adminHref: string; kind: "users" }
> = {
  ielts: { label: "IELTS", adminHref: "/p/ielts", kind: "users" },
  cambridge: {
    label: "Placement Test",
    adminHref: CAMBRIDGE_PLACEMENT_ADMIN_HREF,
    kind: "users",
  },
  exam: { label: "Cambridge", adminHref: "/p/exam", kind: "users" },
  toeic: { label: "TOEIC", adminHref: "/p/toeic", kind: "users" },
  vstep: { label: "VSTEP", adminHref: "/p/vstep", kind: "users" },
  dailytalk: {
    label: "DailyTalk",
    adminHref: "/p/dailytalk",
    kind: "users",
  },
  chinese: { label: "Chinese", adminHref: "/p/chinese", kind: "users" },
};

/** Hub list page size for unique-user sampling (hub max ~100). */
const TAKE = 100;
const OVERVIEW_TTL_MS = 45_000;
const OVERVIEW_HUB_TIMEOUT_MS = 4_000;

type OverviewCacheEntry = { expiresAt: number; value: DashboardOverview };
let overviewCache: OverviewCacheEntry | null = null;
let overviewInflight: Promise<DashboardOverview> | null = null;

function userKey(row: {
  studentName?: string | null;
  studentEmail?: string | null;
}): string {
  const email = row.studentEmail?.trim().toLowerCase() || "";
  if (email) return `e:${email}`;
  const name = row.studentName?.trim().toLowerCase() || "";
  return name ? `n:${name}` : "";
}

function countUnique<T>(
  items: T[],
  keyOf: (item: T) => string,
): number {
  const set = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    if (key) set.add(key);
  }
  return set.size;
}

function bangkokDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function buildLast7Days(timestamps: string[]) {
  const counts = new Map<string, number>();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const key = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
    counts.set(key, 0);
  }
  for (const iso of timestamps) {
    const key = bangkokDayKey(iso);
    if (key && counts.has(key)) {
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return Array.from(counts.entries()).map(([key, count]) => {
    const [, month, day] = key.split("-");
    return { key, label: `${day}/${month}`, count };
  });
}

function scoreBucket(percent: number | null): "high" | "mid" | "low" | "na" {
  if (percent == null || Number.isNaN(percent)) return "na";
  if (percent >= 70) return "high";
  if (percent >= 40) return "mid";
  return "low";
}

function ratioPercent(
  correct: number | null | undefined,
  total: number | null | undefined,
): number | null {
  if (correct == null || total == null || total <= 0) return null;
  return (correct / total) * 100;
}

const chineseLeanSelect = {
  id: true,
  studentName: true,
  branch: true,
  testLabel: true,
  finishedAt: true,
  scoreCorrect: true,
  scoreTotal: true,
  scorePercent: true,
  detailUrl: true,
} as const;

/** Uses PlacementAttempt (source, finishedAt) / (source, branch, finishedAt). */
async function listLocalChineseAttempts(): Promise<{
  items: DashboardActivityItem[];
  count: number;
  uniqueUsers: number;
  ok: boolean;
  error?: string;
}> {
  try {
    const where = { source: "chinese" } as const;
    // DISTINCT in SQL — avoid unbounded groupBy pulling every name into Node.
    const [count, rows, uniqueRows] = await Promise.all([
      prisma.placementAttempt.count({ where }),
      prisma.placementAttempt.findMany({
        where,
        select: chineseLeanSelect,
        orderBy: { finishedAt: "desc" },
        take: TAKE,
      }),
      prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT "studentName")::bigint AS count
        FROM "PlacementAttempt"
        WHERE source = ${"chinese"}
      `,
    ]);
    const uniqueUsers = Number(uniqueRows[0]?.count ?? 0);
    const items = rows.map((row) => {
      const scorePercent =
        row.scorePercent ??
        ratioPercent(row.scoreCorrect, row.scoreTotal);
      const scoreText =
        row.scoreCorrect != null && row.scoreTotal != null
          ? `${row.scoreCorrect}/${row.scoreTotal}`
          : row.scoreCorrect != null
            ? String(row.scoreCorrect)
            : "—";
      return {
        id: `chinese-${row.id}`,
        product: "chinese" as const,
        productLabel: PRODUCT_META.chinese.label,
        studentName: row.studentName,
        title: row.testLabel,
        finishedAt: row.finishedAt.toISOString(),
        scoreText,
        scorePercent,
        branch: row.branch === "XVNT" ? ("XVNT" as const) : ("NTL" as const),
        detailUrl: row.detailUrl?.trim() || `/p/chinese/${row.id}`,
        adminHref: PRODUCT_META.chinese.adminHref,
      };
    });
    return {
      items,
      count,
      uniqueUsers,
      ok: true,
    };
  } catch {
    return {
      items: [],
      count: 0,
      uniqueUsers: 0,
      ok: false,
      error: "CHINESE_LOCAL_FAILED",
    };
  }
}

/**
 * Lean multi-product hub overview for AdminPanel home.
 * Hubs run with a short timeout and fail independently so one slow product
 * does not hold the rest. Successful overviews are cached in-process.
 */
export async function aggregateDashboard(opts?: {
  fresh?: boolean;
}): Promise<DashboardOverview> {
  if (!opts?.fresh && overviewCache && overviewCache.expiresAt > Date.now()) {
    return overviewCache.value;
  }
  if (!opts?.fresh && overviewInflight) return overviewInflight;

  const run = buildDashboardOverview().then((value) => {
    if (value.stats.sourcesOk > 0) {
      overviewCache = { value, expiresAt: Date.now() + OVERVIEW_TTL_MS };
    }
    return value;
  });

  if (opts?.fresh) return run;

  let current: Promise<DashboardOverview> | null = null;
  current = run.finally(() => {
    if (overviewInflight === current) overviewInflight = null;
  });
  overviewInflight = current;
  return current;
}

async function buildDashboardOverview(): Promise<DashboardOverview> {
  const [
    placementResult,
    examResult,
    toeicResult,
    vstepResult,
    dailyTalkResult,
    dailyTalkActivityResult,
    chineseResult,
  ] = await Promise.allSettled([
    aggregatePlacement(
      { source: "all", take: TAKE },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    fetchExamAttempts(
      { take: TAKE, status: "all" },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    fetchToeicAttempts(
      { take: TAKE, status: "all" },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    fetchVstepAttempts(
      { take: TAKE, status: "all" },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    fetchDailyTalkAdmin(
      { section: "overview" },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    fetchDailyTalkAdmin(
      { section: "activity", take: 20 },
      { timeoutMs: OVERVIEW_HUB_TIMEOUT_MS },
    ),
    listLocalChineseAttempts(),
  ]);

  const placement =
    placementResult.status === "fulfilled"
      ? placementResult.value
      : failedPlacement();
  const exam =
    examResult.status === "fulfilled" ? examResult.value : failedExam();
  const toeic =
    toeicResult.status === "fulfilled" ? toeicResult.value : failedToeic();
  const vstep =
    vstepResult.status === "fulfilled" ? vstepResult.value : failedVstep();
  const dailyTalk =
    dailyTalkResult.status === "fulfilled"
      ? dailyTalkResult.value
      : failedDailyTalk("overview");
  const dailyTalkActivity =
    dailyTalkActivityResult.status === "fulfilled"
      ? dailyTalkActivityResult.value
      : failedDailyTalk("activity");
  const chinese =
    chineseResult.status === "fulfilled"
      ? chineseResult.value
      : {
          items: [] as DashboardActivityItem[],
          count: 0,
          uniqueUsers: 0,
          ok: false,
          error: "CHINESE_LOCAL_FAILED",
        };

  const recent: DashboardActivityItem[] = [];
  const scoreSamples: number[] = [];
  const scoreBands = { high: 0, mid: 0, low: 0, na: 0 };
  const byBranch = { NTL: 0, XVNT: 0 };
  const dayTimestamps: string[] = [];

  const pushScore = (percent: number | null) => {
    const band = scoreBucket(percent);
    scoreBands[band] += 1;
    if (percent != null && !Number.isNaN(percent)) scoreSamples.push(percent);
  };

  for (const row of placement.items) {
    const product: DashboardProductId =
      row.source === "cambridge" ? "cambridge" : "ielts";
    const scorePercent = row.scorePercent;
    const scoreText =
      row.scoreCorrect != null && row.scoreTotal != null
        ? `${row.scoreCorrect}/${row.scoreTotal}`
        : row.scoreCorrect != null
          ? String(row.scoreCorrect)
          : "—";
    recent.push({
      id: `${product}-${row.id}`,
      product,
      productLabel: PRODUCT_META[product].label,
      studentName: row.studentName,
      title: row.testLabel,
      finishedAt: row.finishedAt,
      scoreText,
      scorePercent,
      branch: row.branch,
      detailUrl: row.detailUrl,
      adminHref: PRODUCT_META[product].adminHref,
    });
    dayTimestamps.push(row.finishedAt);
    pushScore(scorePercent);
    if (row.branch === "NTL" || row.branch === "XVNT") {
      byBranch[row.branch] += 1;
    }
  }

  for (const row of exam.items) {
    const finishedAt = row.submittedAt || row.startedAt;
    if (!finishedAt) continue;
    const scorePercent = ratioPercent(row.scoreTotal, row.scoreMax);
    const scoreText =
      row.scoreTotal != null
        ? `${row.scoreTotal}/${row.scoreMax}`
        : "—";
    recent.push({
      id: `exam-${row.id}`,
      product: "exam",
      productLabel: PRODUCT_META.exam.label,
      studentName: row.studentName,
      title: row.examTitle || row.examLevel || "Cambridge",
      finishedAt,
      scoreText,
      scorePercent,
      branch: null,
      detailUrl: row.detailUrl,
      adminHref: PRODUCT_META.exam.adminHref,
    });
    dayTimestamps.push(finishedAt);
    pushScore(scorePercent);
  }

  for (const row of toeic.items) {
    const finishedAt = row.submittedAt || row.startedAt;
    if (!finishedAt) continue;
    const scorePercent = ratioPercent(row.correct, row.total);
    const scoreText =
      row.correct != null && row.total != null
        ? `${row.correct}/${row.total}`
        : "—";
    recent.push({
      id: `toeic-${row.id}`,
      product: "toeic",
      productLabel: PRODUCT_META.toeic.label,
      studentName: row.studentName,
      title: row.examTitle || row.practiceLabel || "TOEIC",
      finishedAt,
      scoreText,
      scorePercent,
      branch: null,
      detailUrl: row.detailUrl,
      adminHref: PRODUCT_META.toeic.adminHref,
    });
    dayTimestamps.push(finishedAt);
    pushScore(scorePercent);
  }

  for (const row of vstep.items) {
    const finishedAt = row.submittedAt || row.updatedAt || row.startedAt;
    if (!finishedAt) continue;
    const parts: string[] = [];
    if (row.listeningScore != null) parts.push(`L${row.listeningScore}`);
    if (row.readingScore != null) parts.push(`R${row.readingScore}`);
    recent.push({
      id: `vstep-${row.id}`,
      product: "vstep",
      productLabel: PRODUCT_META.vstep.label,
      studentName: row.studentName,
      title: row.examTitle || row.practiceLabel || "VSTEP",
      finishedAt,
      scoreText: parts.length ? parts.join(" · ") : "—",
      scorePercent: null,
      branch: null,
      detailUrl: row.detailUrl,
      adminHref: PRODUCT_META.vstep.adminHref,
    });
    dayTimestamps.push(finishedAt);
    pushScore(null);
  }

  for (const row of chinese.items) {
    recent.push(row);
    dayTimestamps.push(row.finishedAt);
    pushScore(row.scorePercent);
    if (row.branch) byBranch[row.branch] += 1;
  }

  if (dailyTalkActivity.source.ok && dailyTalkActivity.section === "activity") {
    for (const group of dailyTalkActivity.groups ?? []) {
      const finishedAt = group.latest?.createdAt;
      if (!finishedAt) continue;
      recent.push({
        id: `dailytalk-${group.key}`,
        product: "dailytalk",
        productLabel: PRODUCT_META.dailytalk.label,
        studentName: group.userName || "DailyTalk",
        title: group.latest.label || group.latest.action || "Hoạt động",
        finishedAt,
        scoreText: "—",
        scorePercent: null,
        branch: null,
        detailUrl: PRODUCT_META.dailytalk.adminHref,
        adminHref: PRODUCT_META.dailytalk.adminHref,
      });
      // DailyTalk activity is not an exam attempt — exclude from 7-day attempt totals.
    }
  }

  recent.sort(
    (a, b) =>
      new Date(b.finishedAt).getTime() - new Date(a.finishedAt).getTime(),
  );

  const todayKey = bangkokDayKey(new Date().toISOString());
  const todayCount = dayTimestamps.filter(
    (iso) => bangkokDayKey(iso) === todayKey,
  ).length;

  const ieltsAttempts = placement.stats.bySource.ielts;
  const cambridgeAttempts = placement.stats.bySource.cambridge;
  const examAttempts = exam.stats.total;
  const toeicAttempts = toeic.stats.total;
  const vstepAttempts = vstep.stats.total;
  const chineseAttempts = chinese.count;

  const ieltsUsers = countUnique(
    placement.items.filter((row) => row.source === "ielts"),
    (row) => userKey({ studentName: row.studentName }),
  );
  const cambridgeUsers = countUnique(
    placement.items.filter((row) => row.source === "cambridge"),
    (row) => userKey({ studentName: row.studentName }),
  );
  const examUsers = countUnique(exam.items, (row) =>
    userKey({ studentName: row.studentName }),
  );
  const toeicUsers = countUnique(toeic.items, (row) =>
    userKey({
      studentName: row.studentName,
      studentEmail: row.studentEmail,
    }),
  );
  const vstepUsers = countUnique(vstep.items, (row) =>
    userKey({
      studentName: row.studentName,
      studentEmail: row.studentEmail,
    }),
  );

  const dailyTalkStats =
    dailyTalk.source.ok && dailyTalk.section === "overview" && dailyTalk.stats
      ? dailyTalk.stats
      : null;
  const dailyTalkUsers = dailyTalkStats
    ? dailyTalkStats.active + dailyTalkStats.leads
    : 0;

  const byProduct: DashboardProductStat[] = [
    {
      id: "ielts",
      label: PRODUCT_META.ielts.label,
      count: ieltsUsers,
      ok: placement.sources.ielts.ok,
      error: placement.sources.ielts.error,
      kind: "users",
    },
    {
      id: "cambridge",
      label: PRODUCT_META.cambridge.label,
      count: cambridgeUsers,
      ok: placement.sources.cambridge.ok,
      error: placement.sources.cambridge.error,
      kind: "users",
    },
    {
      id: "exam",
      label: PRODUCT_META.exam.label,
      count: examUsers,
      ok: exam.source.ok,
      error: exam.source.error,
      kind: "users",
    },
    {
      id: "toeic",
      label: PRODUCT_META.toeic.label,
      count: toeicUsers,
      ok: toeic.source.ok,
      error: toeic.source.error,
      kind: "users",
    },
    {
      id: "vstep",
      label: PRODUCT_META.vstep.label,
      count: vstepUsers,
      ok: vstep.source.ok,
      error: vstep.source.error,
      kind: "users",
    },
    {
      id: "dailytalk",
      label: PRODUCT_META.dailytalk.label,
      count: dailyTalkUsers,
      ok: dailyTalk.source.ok,
      error: dailyTalk.source.ok ? undefined : dailyTalk.source.error,
      kind: "users",
    },
    {
      id: "chinese",
      label: PRODUCT_META.chinese.label,
      count: chinese.uniqueUsers,
      ok: chinese.ok,
      error: chinese.error,
      kind: "users",
    },
  ];

  const totalAttempts =
    ieltsAttempts +
    cambridgeAttempts +
    examAttempts +
    toeicAttempts +
    vstepAttempts +
    chineseAttempts;

  const sourcesOk = byProduct.filter((p) => p.ok).length;
  const scoredCount = scoreSamples.length;
  const avgPercent = scoredCount
    ? scoreSamples.reduce((sum, n) => sum + n, 0) / scoredCount
    : null;

  return {
    generatedAt: new Date().toISOString(),
    stats: {
      totalAttempts,
      todayCount,
      byBranch,
      avgPercent,
      scoredCount,
      scoreBands,
      dailyTalk: dailyTalkStats,
      sourcesOk,
      sourcesTotal: byProduct.length,
    },
    byProduct,
    last7Days: buildLast7Days(dayTimestamps),
    recent: recent.slice(0, 12),
  };
}

function failedPlacement(): Awaited<ReturnType<typeof aggregatePlacement>> {
  return {
    generatedAt: new Date().toISOString(),
    items: [],
    stats: {
      total: 0,
      byBranch: { NTL: 0, XVNT: 0 },
      bySource: { ielts: 0, cambridge: 0 },
    },
    sources: {
      ielts: { ok: false, error: "HUB_FAILED" },
      cambridge: { ok: false, error: "HUB_FAILED" },
    },
  };
}

function failedExam(): Awaited<ReturnType<typeof fetchExamAttempts>> {
  return {
    generatedAt: new Date().toISOString(),
    items: [],
    stats: { total: 0, submitted: 0, draft: 0 },
    source: { ok: false, error: "HUB_FAILED" },
  };
}

function failedToeic(): Awaited<ReturnType<typeof fetchToeicAttempts>> {
  return {
    generatedAt: new Date().toISOString(),
    items: [],
    stats: { total: 0, submitted: 0, active: 0, expired: 0 },
    source: { ok: false, error: "HUB_FAILED" },
  };
}

function failedVstep(): Awaited<ReturnType<typeof fetchVstepAttempts>> {
  return {
    generatedAt: new Date().toISOString(),
    items: [],
    stats: { total: 0, submitted: 0, active: 0, expired: 0 },
    source: { ok: false, error: "HUB_FAILED" },
  };
}

function failedDailyTalk(
  section: "overview" | "activity",
): Awaited<ReturnType<typeof fetchDailyTalkAdmin>> {
  return {
    generatedAt: new Date().toISOString(),
    section,
    source: { ok: false, error: "HUB_FAILED" },
    stats: { leads: 0, active: 0, paused: 0, support: 0 },
    supportPreview: [],
    groups: [],
  };
}
