import { dayVN } from "@/lib/class-web";
import { meeting, minuteVN } from "@/lib/class-sessions";

type Reader = {
  id: string;
  openedAt: Date | null;
  dataAt: Date | null;
  retryReadAt: Date | null;
  readFailures: number;
};

export function pickRead(
  rows: Reader[],
  schedule: (id: string) => string | undefined,
  now: Date,
  preload: boolean,
) {
  const ms = now.getTime(),
    time = minuteVN(ms),
    today = dayVN(ms);
  const choices = rows.flatMap((c) => {
    if (c.retryReadAt && c.retryReadAt > now) return [];
    const age = ms - (c.dataAt?.getTime() ?? 0);
    if (age < 55000) return [];
    const timetable = schedule(c.id);
    if (timetable === undefined) return [];
    // A requested retry outlives the four-minute foreground window.
    const foreground = !!c.openedAt && (ms - c.openedAt.getTime() <= 240000 || !!c.retryReadAt);
    let rank = foreground ? (c.dataAt ? 1 : 0) : 6;
    if (!foreground && preload) {
      const slot = meeting(timetable, today, time);
      const until = Date.parse(today + "T" + slot.start + ":00+07:00") - ms;
      if (slot.rank <= 1 && age >= 1800000) rank = until <= 3600000 ? 2 : 3;
      else if (!c.dataAt) rank = 4;
      else if (age >= 86400000) rank = 5;
    }
    return rank < 6 ? [{ id: c.id, rank, age, background: !foreground }] : [];
  });
  return choices.sort((a, b) => a.rank - b.rank || b.age - a.age || a.id.localeCompare(b.id))[0];
}
export function failedRead(count: number, now = Date.now(), readIssue = "SOURCE") {
  return {
    readFailures: count + 1,
    readIssue,
    dataAt: null,
    retryReadAt: new Date(now + [5, 15, 60][Math.min(count, 2)] * 60000),
  };
}
export type ReadState = "loading" | "queued" | "ready" | "stale" | "empty" | "error";
export function readLabel(
  row: { readIssue: string | null; lastReadAt: Date | null; dataAt: Date | null; openedAt: Date | null },
  running: boolean,
): ReadState {
  const latest = row.dataAt ?? row.lastReadAt;
  if (running) return "loading";
  if (row.readIssue) return latest ? "stale" : "error";
  if (!latest) return row.openedAt && Date.now() - row.openedAt.getTime() < 240000 ? "queued" : "empty";
  return Date.now() - latest.getTime() > 86400000 ? "stale" : "ready";
}
