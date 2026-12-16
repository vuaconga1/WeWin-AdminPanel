import "server-only";
import { prisma } from "@/lib/db";
import { getHeadcounts, type Branch, type Classroom, type Packet, type Table } from "./contract";
import { summarizeClass } from "./metrics";

const METRICS_SECTION = "metrics";
const OVERVIEW_TTL_MS = 30_000;

type ClassMetrics = ReturnType<typeof summarizeClass>;
type MetricsPayload = {
  day: string;
  enrollmentCount: number | null;
  metrics: ClassMetrics;
};

type OverviewResult = {
  counts: ReturnType<typeof getHeadcounts>;
  branches: Array<{ branch: Branch; updatedAt: Date }>;
  classes: Array<
    Omit<Classroom, "roster"> & {
      branch: Branch;
      enrollmentCount: number | null;
      updatedAt: Date | null;
      failed: boolean;
      metrics: ClassMetrics;
    }
  >;
};

type Directory = { branch: Branch; dataAt: Date; payload: Classroom[] };

type OverviewCacheEntry = { expiresAt: number; value: OverviewResult };
const overviewCache = new Map<string, OverviewCacheEntry>();

function bangkokDay(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function invalidateOverviewCache(branch?: Branch) {
  if (branch) overviewCache.delete(branch);
  overviewCache.delete("all");
}

function isMetricsPayload(value: unknown): value is MetricsPayload {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.day === "string" && row.metrics != null && typeof row.metrics === "object";
}

export async function saveAcademicPacket(branch: Branch, packet: Packet) {
  const observed = new Date(packet.observedAt);
  const records = packet.kind === "directory" ? [{
    profileId: "", section: "directory", period: "",
    status: "ok", tables: packet.classes,
  }] : packet.records;
  const queries = records.map(record => prisma.$executeRaw`
    INSERT INTO wewin_academic_snapshot
      (branch, profile_id, section, period, observed_at, data_at, status, payload)
    VALUES
      (${branch}, ${record.profileId}, ${record.section}, ${record.period}, ${observed},
       ${record.status === "ok" ? observed : null}, ${record.status},
       ${record.tables ? JSON.stringify(record.tables) : null}::jsonb)
    ON CONFLICT (branch, profile_id, section, period) DO UPDATE
    SET observed_at = EXCLUDED.observed_at, status = EXCLUDED.status,
        data_at = COALESCE(EXCLUDED.data_at, wewin_academic_snapshot.data_at),
        payload = COALESCE(EXCLUDED.payload, wewin_academic_snapshot.payload)
    WHERE wewin_academic_snapshot.observed_at < EXCLUDED.observed_at
  `);
  await prisma.$transaction(queries);
  invalidateOverviewCache(branch);
  // Persist same-day lean metrics so overview can skip live JSON payloads.
  try {
    const profileIds =
      packet.kind === "detail"
        ? [...new Set(packet.records.map((r) => r.profileId))]
        : undefined;
    await refreshAcademicMetrics(branch, profileIds);
  } catch (err) {
    console.error("[academic] metrics refresh failed", branch, err);
  }
}

async function directories(branch?: Branch): Promise<Directory[]> {
  const rows = await prisma.weWinAcademicSnapshot.findMany({
    where: { section: "directory", profileId: "", period: "", ...(branch ? { branch } : {}) },
    select: { branch: true, dataAt: true, payload: true },
  });
  return rows.flatMap(r => r.dataAt && Array.isArray(r.payload) ? [{
    branch: r.branch as Branch, dataAt: r.dataAt, payload: r.payload as unknown as Classroom[],
  }] : []);
}

/** Recompute and store lean per-class metrics for one branch (section=metrics). */
export async function refreshAcademicMetrics(
  branch: Branch,
  profileIds?: string[],
) {
  const [directory] = await directories(branch);
  if (!directory) return;

  const wanted = profileIds?.length ? new Set(profileIds) : null;
  const active = directory.payload.filter(
    (c) =>
      c.availability === "active" && (!wanted || wanted.has(c.profileId)),
  );
  const now = new Date();
  const day = bangkokDay(now);

  if (!active.length) {
    invalidateOverviewCache(branch);
    return;
  }

  const liveRows = await prisma.weWinAcademicSnapshot.findMany({
    where: {
      branch,
      period: "live",
      status: "ok",
      section: { in: ["tests", "feedback", "attendance", "lessons"] },
      profileId: { in: active.map((c) => c.profileId) },
    },
    select: { profileId: true, section: true, payload: true },
  });

  const summaries = new Map<string, Record<string, Table[]>>();
  for (const r of liveRows) {
    if (!Array.isArray(r.payload)) continue;
    const snapshot = summaries.get(r.profileId) ?? {};
    snapshot[r.section] = r.payload as unknown as Table[];
    summaries.set(r.profileId, snapshot);
  }

  const observed = now;
  await prisma.$transaction(
    active.map((classroom) => {
      const metrics = summarizeClass(classroom, summaries.get(classroom.profileId) ?? {}, now);
      const enrollmentCount = getHeadcounts([classroom]).enrollments;
      const payload: MetricsPayload = { day, enrollmentCount, metrics };
      return prisma.$executeRaw`
        INSERT INTO wewin_academic_snapshot
          (branch, profile_id, section, period, observed_at, data_at, status, payload)
        VALUES
          (${branch}, ${classroom.profileId}, ${METRICS_SECTION}, ${"live"}, ${observed},
           ${observed}, ${"ok"}, ${JSON.stringify(payload)}::jsonb)
        ON CONFLICT (branch, profile_id, section, period) DO UPDATE
        SET observed_at = EXCLUDED.observed_at,
            data_at = EXCLUDED.data_at,
            status = EXCLUDED.status,
            payload = EXCLUDED.payload
      `;
    }),
  );
  invalidateOverviewCache(branch);
}

async function readAcademicOverviewUncached(branch?: Branch): Promise<OverviewResult> {
  const data = await directories(branch);
  const classes = data.flatMap((d) => d.payload.map((c) => ({ ...c, branch: d.branch })));
  const scope = data.map((d) => ({
    branch: d.branch,
    profileId: { in: d.payload.map((c) => c.profileId) },
  }));
  const now = new Date();
  const today = bangkokDay(now);

  if (!classes.length) {
    return { counts: getHeadcounts([]), branches: [], classes: [] };
  }

  const [updates, storedMetrics] = await Promise.all([
    prisma.weWinAcademicSnapshot.findMany({
      where: {
        section: { notIn: ["directory", METRICS_SECTION] },
        period: "live",
        OR: scope,
      },
      select: { profileId: true, branch: true, dataAt: true, status: true },
    }),
    prisma.weWinAcademicSnapshot.findMany({
      where: {
        section: METRICS_SECTION,
        period: "live",
        status: "ok",
        OR: scope,
      },
      select: { profileId: true, branch: true, payload: true },
    }),
  ]);

  const metricsByKey = new Map<string, MetricsPayload>();
  for (const row of storedMetrics) {
    if (!isMetricsPayload(row.payload)) continue;
    metricsByKey.set(`${row.branch}|${row.profileId}`, row.payload);
  }

  const needLive = classes.filter((c) => {
    if (c.availability !== "active") return false;
    const stored = metricsByKey.get(`${c.branch}|${c.profileId}`);
    return !stored || stored.day !== today;
  });

  const liveScope = needLive.reduce<Array<{ branch: Branch; profileId: string }>>((acc, c) => {
    acc.push({ branch: c.branch, profileId: c.profileId });
    return acc;
  }, []);

  const liveInputs = liveScope.length
    ? await prisma.weWinAcademicSnapshot.findMany({
        where: {
          section: { in: ["tests", "feedback", "attendance", "lessons"] },
          period: "live",
          status: "ok",
          OR: liveScope.map((s) => ({ branch: s.branch, profileId: s.profileId })),
        },
        select: { profileId: true, branch: true, section: true, payload: true },
      })
    : [];

  const summaries = new Map<string, Record<string, Table[]>>();
  for (const r of liveInputs) {
    if (!Array.isArray(r.payload)) continue;
    const key = `${r.branch}|${r.profileId}`;
    const snapshot = summaries.get(key) ?? {};
    snapshot[r.section] = r.payload as unknown as Table[];
    summaries.set(key, snapshot);
  }

  const stamp = new Map<string, { updatedAt: Date | null; failed: boolean }>();
  for (const r of updates) {
    const key = `${r.branch}|${r.profileId}`;
    const entry = stamp.get(key);
    // Keep earliest dataAt across live sections (same as pre-EPES behavior).
    stamp.set(key, {
      updatedAt:
        !entry?.updatedAt || (r.dataAt && r.dataAt < entry.updatedAt)
          ? r.dataAt
          : entry.updatedAt,
      failed: Boolean(entry?.failed) || r.status === "error",
    });
  }

  return {
    counts: getHeadcounts(classes),
    branches: data.map(({ branch: id, dataAt }) => ({ branch: id, updatedAt: dataAt })),
    classes: classes.map(({ roster, ...c }) => {
      const key = `${c.branch}|${c.profileId}`;
      const stored = metricsByKey.get(key);
      const metrics =
        stored && stored.day === today
          ? stored.metrics
          : summarizeClass({ ...c, roster }, summaries.get(key) ?? {}, now);
      const enrollmentCount =
        c.availability === "active"
          ? stored && stored.day === today && stored.enrollmentCount != null
            ? stored.enrollmentCount
            : getHeadcounts([{ ...c, roster }]).enrollments
          : null;
      return {
        ...c,
        enrollmentCount,
        ...(stamp.get(key) ?? { updatedAt: null, failed: false }),
        metrics,
      };
    }),
  };
}

export async function readAcademicOverview(branch?: Branch): Promise<OverviewResult> {
  const cacheKey = branch ?? "all";
  const hit = overviewCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const value = await readAcademicOverviewUncached(branch);
  overviewCache.set(cacheKey, { value, expiresAt: Date.now() + OVERVIEW_TTL_MS });
  return value;
}

export async function readAcademicClass(branch: Branch, profileId: string, section: string, period: string) {
  const [directory] = await directories(branch);
  const classroom = directory?.payload.find(c => c.profileId === profileId);
  if (!classroom) return null;
  if (section === "roster") return { classroom, periods: [], snapshot: null };
  const key = { branch, profileId, section };
  const [periods, snapshot] = await Promise.all([
    prisma.weWinAcademicSnapshot.findMany({ where: key, select: { period: true }, orderBy: { period: "desc" } }),
    prisma.weWinAcademicSnapshot.findUnique({ where: { branch_profileId_section_period: { ...key, period } },
      select: { status: true, dataAt: true, observedAt: true, payload: true } }),
  ]);
  return { classroom, periods: periods.map(p => p.period), snapshot };
}
