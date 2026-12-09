import { prisma } from "@/lib/db";
import { getHeadcounts, type Branch, type Classroom, type Packet, type Table } from "./contract";
import { summarizeClass } from "./metrics";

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
}

type Directory = { branch: Branch; dataAt: Date; payload: Classroom[] };

async function directories(branch?: Branch): Promise<Directory[]> {
  const rows = await prisma.weWinAcademicSnapshot.findMany({
    where: { section: "directory", profileId: "", period: "", ...(branch ? { branch } : {}) },
  });
  return rows.flatMap(r => r.dataAt && Array.isArray(r.payload) ? [{
    branch: r.branch as Branch, dataAt: r.dataAt, payload: r.payload as unknown as Classroom[],
  }] : []);
}

export async function readAcademicOverview(branch?: Branch) {
  const data = await directories(branch);
  const classes = data.flatMap(d => d.payload.map(c => ({ ...c, branch: d.branch })));
  const scope = data.map(d => ({ branch: d.branch, profileId: { in: d.payload.map(c => c.profileId) } }));
  const [updates, inputs] = classes.length ? await Promise.all([
    prisma.weWinAcademicSnapshot.findMany({
      where: { section: { not: "directory" }, period: "live", OR: scope },
      select: { profileId: true, branch: true, dataAt: true, status: true },
    }),
    prisma.weWinAcademicSnapshot.findMany({
      where: { section: { in: ["tests", "feedback", "attendance", "lessons"] }, period: "live", status: "ok", OR: scope },
      select: { profileId: true, branch: true, section: true, payload: true },
    }),
  ]) : [[], []];
  const summaries = new Map<string, Record<string, Table[]>>();
  for (const r of inputs) {
    if (!Array.isArray(r.payload)) continue;
    const key = r.branch + "|" + r.profileId;
    const snapshot = summaries.get(key) ?? {};
    snapshot[r.section] = r.payload as unknown as Table[];
    summaries.set(key, snapshot);
  }
  const stamp = new Map<string, { updatedAt: Date | null; failed: boolean }>();
  for (const r of updates) {
    const key = r.branch + "|" + r.profileId, entry = stamp.get(key);
    stamp.set(key, {
      updatedAt: !entry?.updatedAt || (r.dataAt && r.dataAt < entry.updatedAt) ? r.dataAt : entry.updatedAt,
      failed: Boolean(entry?.failed) || r.status === "error",
    });
  }
  const now = new Date();
  return {
    counts: getHeadcounts(classes),
    branches: data.map(({ branch: id, dataAt }) => ({ branch: id, updatedAt: dataAt })),
    classes: classes.map(({ roster, ...c }) => {
      const key = c.branch + "|" + c.profileId;
      return {
        ...c, enrollmentCount: c.availability === "active" ? getHeadcounts([{ ...c, roster }]).enrollments : null,
        ...(stamp.get(key) ?? { updatedAt: null, failed: false }),
        metrics: summarizeClass({ ...c, roster }, summaries.get(key) ?? {}, now),
      };
    }),
  };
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
