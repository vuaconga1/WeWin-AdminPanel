import { prisma } from "@/lib/db";
import { aggregatePlacement } from "@/lib/aggregate-placement";
import { fetchDailyTalkAdmin } from "@/lib/dailytalk-admin";
import { fetchExamAttempts } from "@/lib/exam-attempts";
import { fetchToeicAttempts } from "@/lib/toeic-attempts";
import { fetchVstepAttempts } from "@/lib/vstep-attempts";
import type { ProductId } from "@/lib/products";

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
  kind: "attempts" | "learners";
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
  { label: string; adminHref: string; kind: "attempts" | "learners" }
> = {
  ielts: { label: "IELTS", adminHref: "/p/ielts", kind: "attempts" },
  cambridge: {
    label: "Cambridge",
    adminHref: "/p/cambridge",
    kind: "attempts",
  },
  exam: { label: "Exam", adminHref: "/p/exam", kind: "attempts" },
  toeic: { label: "TOEIC", adminHref: "/p/toeic", kind: "attempts" },
  vstep: { label: "VSTEP", adminHref: "/p/vstep", kind: "attempts" },
  dailytalk: {
    label: "DailyTalk",
    adminHref: "/p/dailytalk",
    kind: "learners",
  },
  chinese: { label: "Chinese", adminHref: "/p/chinese", kind: "attempts" },
};

const TAKE = 40;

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
  ok: boolean;
  error?: string;
}> {
  try {
    const where = { source: "chinese" } as const;
    const [count, rows] = await Promise.all([
      prisma.placementAttempt.count({ where }),
      prisma.placementAttempt.findMany({
        where,
        select: chineseLeanSelect,
        orderBy: { finishedAt: "desc" },
        take: TAKE,
      }),
    ]);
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
    return { items, count, ok: true };
  } catch {
    return {
      items: [],
      count: 0,
      ok: false,
      error: "CHINESE_LOCAL_FAILED",
    };
  }
}

/**
 * Lean multi-product hub overview for AdminPanel home.
 * Fetches hubs in parallel — no deep clone of payloads.
 */
export async function aggregateDashboard(): Promise<DashboardOverview> {
  const [
    placement,
    exam,
    toeic,
    vstep,
    dailyTalk,
    dailyTalkActivity,
    chinese,
  ] = await Promise.all([
    aggregatePlacement({ source: "all", take: TAKE }),
    fetchExamAttempts({ take: TAKE, status: "all" }),
    fetchToeicAttempts({ take: TAKE, status: "all" }),
    fetchVstepAttempts({ take: TAKE, status: "all" }),
    fetchDailyTalkAdmin({ section: "overview" }),
    fetchDailyTalkAdmin({ section: "activity", take: 20 }),
    listLocalChineseAttempts(),
  ]);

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
      title: row.examTitle || row.examLevel || "Exam",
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
      dayTimestamps.push(finishedAt);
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

  const ieltsCount = placement.stats.bySource.ielts;
  const cambridgeCount = placement.stats.bySource.cambridge;
  const examCount = exam.stats.total;
  const toeicCount = toeic.stats.total;
  const vstepCount = vstep.stats.total;
  const chineseCount = chinese.count;

  const dailyTalkStats =
    dailyTalk.source.ok && dailyTalk.section === "overview" && dailyTalk.stats
      ? dailyTalk.stats
      : null;
  const dailyTalkCount = dailyTalkStats
    ? dailyTalkStats.active + dailyTalkStats.leads
    : 0;

  const byProduct: DashboardProductStat[] = [
    {
      id: "ielts",
      label: PRODUCT_META.ielts.label,
      count: ieltsCount,
      ok: placement.sources.ielts.ok,
      error: placement.sources.ielts.error,
      kind: "attempts",
    },
    {
      id: "cambridge",
      label: PRODUCT_META.cambridge.label,
      count: cambridgeCount,
      ok: placement.sources.cambridge.ok,
      error: placement.sources.cambridge.error,
      kind: "attempts",
    },
    {
      id: "exam",
      label: PRODUCT_META.exam.label,
      count: examCount,
      ok: exam.source.ok,
      error: exam.source.error,
      kind: "attempts",
    },
    {
      id: "toeic",
      label: PRODUCT_META.toeic.label,
      count: toeicCount,
      ok: toeic.source.ok,
      error: toeic.source.error,
      kind: "attempts",
    },
    {
      id: "vstep",
      label: PRODUCT_META.vstep.label,
      count: vstepCount,
      ok: vstep.source.ok,
      error: vstep.source.error,
      kind: "attempts",
    },
    {
      id: "dailytalk",
      label: PRODUCT_META.dailytalk.label,
      count: dailyTalkCount,
      ok: dailyTalk.source.ok,
      error: dailyTalk.source.ok ? undefined : dailyTalk.source.error,
      kind: "learners",
    },
    {
      id: "chinese",
      label: PRODUCT_META.chinese.label,
      count: chineseCount,
      ok: chinese.ok,
      error: chinese.error,
      kind: "attempts",
    },
  ];

  const totalAttempts =
    ieltsCount +
    cambridgeCount +
    examCount +
    toeicCount +
    vstepCount +
    chineseCount;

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
