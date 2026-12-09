import type { Classroom, Table } from "./contract";

type LiveSection = "tests" | "feedback" | "lessons" | "attendance";
type LiveTables = Partial<Record<LiveSection, Table[]>>;

const studentKey = (code: string) => code.trim().toUpperCase();
const hasValue = (value: string) => Boolean(value.trim()) && !/^(?:[-–—]+|#N\/A|#\S+[!?])$/i.test(value.trim());
const mean = (values: number[]) => values.reduce((sum, value) => sum + value / values.length, 0);

export function isTutorClass(name: string) {
  return /(?:^|[^\p{L}\p{N}])tutor(?:$|[^\p{L}\p{N}])/iu.test(name);
}

function dateKey(value: string) {
  const iso = value.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
  const parts = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/);
  const key = iso ?? (parts ? `${parts[3].length === 2 ? "20" + parts[3] : parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}` : null);
  if (!key) return null;
  const ms = Date.parse(key);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === key ? key : null;
}

function score(value: string) {
  const fraction = value.trim().replaceAll(",", ".").match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!fraction) return null;
  const earned = Number(fraction[1]), maximum = Number(fraction[2]);
  return Number.isFinite(maximum) && maximum > 0 && earned <= maximum ? earned / maximum : null;
}

function latestTest(tables: Table[] | undefined, codes: Set<string>) {
  const results = (tables ?? []).flatMap(table => {
    const perStudent = new Map<string, number[]>();
    for (const [id, , ...raw] of table.rows) {
      const key = studentKey(id);
      if (!codes.has(key)) continue;
      const scores = raw.map(score).filter((value): value is number => value !== null);
      if (scores.length) perStudent.set(key, scores);
    }
    if (!perStudent.size) return [];
    const date = dateKey(table.title.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2}))\b/)?.[0] ?? "");
    const average = mean([...perStudent.values()].map(mean));
    return [{ title: table.title, date, percent: Math.round(average * 1000) / 10, belowThreshold: average < 0.6 - Number.EPSILON, students: perStudent.size }];
  });
  if (results.every(item => item.date)) results.sort((a, b) => a.date!.localeCompare(b.date!));
  return results.at(-1) ?? null;
}

function tracking(live: LiveTables, today: string) {
  if (!live.attendance || !live.lessons) return null;
  const days = new Set<string>(), attendance = new Set<string>(), lessons = new Set<string>();
  for (const table of live.attendance) {
    table.columns.slice(2).forEach((label, offset) => {
      const date = dateKey(label);
      if (!date || date >= today) return;
      days.add(date);
      if (table.rows.some(row => hasValue(row[offset + 2] ?? ""))) attendance.add(date);
    });
  }
  for (const table of live.lessons) {
    for (const [label, ...content] of table.rows) {
      const date = dateKey(label);
      if (!date || date >= today || !content.some(hasValue)) continue;
      days.add(date);
      lessons.add(date);
    }
  }
  return days.size ? { days: days.size, attendance: attendance.size, lessons: lessons.size } : null;
}

export function summarizeClass(classroom: Classroom, live: LiveTables, now = new Date()) {
  const active = classroom.availability === "active";
  const codes = new Set(classroom.roster.map(student => studentKey(student.code)));
  const tutor = isTutorClass(classroom.name);
  if (!active) return { tutor, latestTest: null, feedback: null, tracking: null };
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const hasFeedback = new Set((live.feedback ?? []).flatMap(table => table.rows.flatMap(([id, , ...content]) => {
    const key = studentKey(id);
    return codes.has(key) && content.some(hasValue) ? [key] : [];
  })));
  return {
    tutor,
    latestTest: latestTest(live.tests, codes),
    feedback: live.feedback && codes.size ? { done: hasFeedback.size, total: codes.size } : null,
    tracking: tracking(live, today),
  };
}
