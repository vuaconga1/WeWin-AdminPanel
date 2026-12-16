import { getHeadcounts, packetSchema, type Branch } from "./academic/contract";

export function enrollmentSummary(branch: Branch, dataAt: Date | null, payload: unknown) {
  const directory = packetSchema.safeParse({ kind: "directory", observedAt: dataAt?.toISOString(), classes: payload });
  if (!directory.success || directory.data.kind !== "directory" || !dataAt) {
    return { branch, updatedAt: null, rows: [], unverified: 0 };
  }
  const regular = directory.data.classes.filter(c => !/tutor/i.test(c.name));
  const rows = regular.flatMap(c => {
    if (c.availability !== "active") return [];
    const size = getHeadcounts([c]).enrollments;
    const { name, code, teacher, schedule } = c;
    return size < 5 ? [{ branch, name, code, teacher, schedule, size }] : [];
  }).sort((a, b) => a.size - b.size || a.name.localeCompare(b.name, "vi"));
  return { branch, updatedAt: dataAt, rows, unverified: regular.filter(c => c.availability !== "active").length };
}
