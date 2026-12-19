import { dayVN, nameKey, type Board, type Roster } from "./class-web";
import type { Table } from "@/server/academic/contract";

export const asDate = (day: string) => day.split("-").reverse().join("/");
export const minuteVN = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(11, 16);
export const meaningful = (v?: string) =>
  !!v?.trim() &&
  !/^(?:[-–—]+|#(?:N\/A|REF!|VALUE!|DIV\/0!|ERROR!|NAME\?|NUM!|NULL!|SPILL!|CALC!))$/i.test(v.trim());
export const foldText = (v: string) =>
  v
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");

export function dateKey(input: string) {
  const day = input
    .trim()
    .replace(
      /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/,
      (_, d, m, y) =>
        (y.length === 2 ? "20" : "") + y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0"),
    );
  return /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
    ? day
    : "";
}
export function slots(schedule: string, day: string) {
  const weekday = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][new Date(day + "T00:00:00Z").getUTCDay()];
  const result: { start: string; end: string }[] = [];
  for (const [, days, h, m, eh, em] of schedule
    .toUpperCase()
    .matchAll(
      /\b((?:T[2-7]|CN)(?:\s*[-,\/&+]\s*(?:T[2-7]|CN))*)\s*:?\s*([01]?\d|2[0-3])[:H]([0-5]\d)(?:\s*[-–—]\s*([01]?\d|2[0-3])[:H]([0-5]\d))?/g,
    )) {
    if (!days.includes(weekday)) continue;
    const start = h.padStart(2, "0") + ":" + m,
      end = eh ? eh.padStart(2, "0") + ":" + em : "";
    result.push({ start, end: end > start ? end : "" });
  }
  return result.sort((a, b) => a.start.localeCompare(b.start));
}
export function meeting(schedule: string, day: string, time: string) {
  const times = slots(schedule, day);
  const running = times.find((t) => t.start <= time && t.end > time);
  const upcoming = times.find((t) => t.start >= time);
  const current = running ?? upcoming ?? times.at(-1);
  return {
    rank: running ? 0 : upcoming ? 1 : current ? 2 : 3,
    start: current?.start ?? "",
    end: current?.end ?? "",
  };
}
export type DayData = {
  roster: Roster;
  marks: Record<string, string>;
  daily: Record<string, string>;
  lesson: string[];
};
export function emptyDay(roster: Roster = []): DayData {
  return { roster, marks: Object.create(null), daily: Object.create(null), lesson: [] };
}

// A rollover may have archived only part of a session. Keep the frozen roster,
// adding only students with actual data for that day, never today's entire class.
export function combineDay(live?: DayData, saved?: DayData | null): DayData | undefined {
  if (!saved) return live;
  if (!live) return saved;
  const roster = new Map(saved.roster.map((student) => [student.code, student]));
  for (const student of live.roster) {
    const code = student.code;
    if (!roster.has(code) && (!saved.roster.length || live.marks[code] || live.daily[code]))
      roster.set(code, student);
  }
  // The dated maps only contain validated, non-empty values. Lesson columns
  // are sparse; replacing an entire array would drop fields from the backup.
  const lesson = saved.lesson.slice();
  live.lesson.forEach((value, i) => {
    if (meaningful(value)) lesson[i] = value;
  });
  return {
    roster: [...roster.values()],
    marks: { ...saved.marks, ...live.marks },
    daily: { ...saved.daily, ...live.daily },
    lesson,
  };
}
export function liveDays(board: Board, roster: Roster, today = dayVN()) {
  const days: Record<string, DayData> = {};
  const members = new Set(board.members);
  const included = roster.filter((s) => members.has(s.code));
  for (const [key, value] of Object.entries(board.values)) {
    const [prefix, day, kind, code] = key.split(":");
    if (prefix !== "D" || !dateKey(day) || day > today || !meaningful(value)) continue;
    if (kind === "lesson" && /^[0-5]$/.test(code))
      (days[day] ??= emptyDay(included)).lesson[+code] = value;
    if (!members.has(code)) continue;
    if (kind === "att" && board.attendance.includes(value))
      (days[day] ??= emptyDay(included)).marks[code] = value;
    if (kind === "daily") (days[day] ??= emptyDay(included)).daily[code] = value;
  }
  return days;
}
export function defaultDay(schedule: string, dates: string[], today = dayVN()) {
  if (slots(schedule, today).length) return today;
  return (
    dates
      .filter((d) => d <= today)
      .sort()
      .at(-1) ?? today
  );
}

// Archived attendance/Daily store dates in columns; lesson rows start with a date.
export function archiveDays(records: { section: string; payload: unknown }[], today = dayVN()) {
  const days: Record<string, DayData> = {};
  for (const { section, payload } of records) {
    if (!Array.isArray(payload)) continue;
    for (const table of payload as Table[]) {
      if (section === "lessons") {
        for (const [label, ...fields] of table.rows) {
          const day = dateKey(label);
          if (!day || day > today || !fields.some(meaningful)) continue;
          const item = (days[day] ??= emptyDay());
          fields.forEach((value, i) => {
            if (meaningful(value)) item.lesson[i] = value;
          });
        }
        continue;
      }
      if (section !== "daily" && section !== "attendance") continue;
      const seen = new Set<string>(),
        duplicates = new Set<string>();
      for (const [raw] of table.rows) {
        const code = nameKey(raw);
        if (seen.has(code)) duplicates.add(code);
        seen.add(code);
      }
      table.columns.slice(2).forEach((label, i) => {
        const day = dateKey(label);
        if (!day || day > today || !table.rows.some((r) => meaningful(r[i + 2]))) return;
        const item = (days[day] ??= emptyDay());
        for (const [raw, name, ...cells] of table.rows) {
          const code = nameKey(raw);
          if (!code || duplicates.has(code)) continue;
          if (!item.roster.some((r) => r.code === code)) item.roster.push({ code, name });
          if (meaningful(cells[i])) (section === "daily" ? item.daily : item.marks)[code] = cells[i];
        }
      });
    }
  }
  return days;
}
