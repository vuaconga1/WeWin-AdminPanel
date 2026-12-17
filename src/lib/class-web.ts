import { z } from "zod";
import { isTeachingRole } from "./roles";
export const manages = (role: string) => role === "ADMIN" || role === "ACA";
export const allowed = (role: string) => manages(role) || isTeachingRole(role);
export const nameKey = (s: string) =>
  s.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleUpperCase("vi");
export const dayVN = (t = Date.now()) => new Date(t + 7 * 3600000).toISOString().slice(0, 10);
export const codeSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/);
export const unitSchema = z.union([
  z
    .string()
    .regex(/^D:\d{4}-\d\d-\d\d$/)
    .refine((s) => z.iso.date().safeParse(s.slice(2)).success),
  z.string().regex(/^T:[\w-]{1,100}$/),
]);
export const staffSchema = z
  .array(z.object({ name: z.string().trim().min(1).max(160), role: z.enum(["GV1", "GV2", "TA"]) }))
  .max(20);
export type Staff = z.infer<typeof staffSchema>;
export type Grants = Record<string, string[]>;
export const boardSchema = z.object({
  cycle: z.string().min(1).max(120),
  tests: z
    .array(
      z.object({
        id: codeSchema,
        label: z.string().max(180),
        skills: z.array(z.string().max(45)).min(1).max(4),
      }),
    )
    .max(60),
  feedback: z.array(z.string().max(200)).length(7),
  attendance: z.array(z.string().min(1).max(60)).min(1).max(30),
  members: z.array(codeSchema),
  excluded: z.array(codeSchema),
  values: z.record(z.string().max(200), z.string().max(8000)),
  dailyRequired: z.boolean(),
  zalo: z.boolean(),
});
export type Board = z.infer<typeof boardSchema>;
export type Roster = { code: string; name: string }[];
export type Patch = { base: string; value: string; actor: string; unit: string; cycle: string };
export type Patches = Record<string, Patch>;
export const lessonFields = [
  "Nội dung buổi học",
  "Từ vựng và ngữ pháp",
  "Kỹ năng",
  "Bài tập về nhà",
  "Tài liệu",
  "Ghi chú / Nhận xét chung",
];
export function grantsFor(
  staff: Staff,
  scope: string,
  people: { id: string; fullName: string | null }[],
  links: { scope: string; userId: string; name: string }[],
) {
  const grants: Grants = Object.create(null);
  for (const s of staff) {
    const name = nameKey(s.name);
    if (!name) continue;
    const candidates = people.filter((p) => nameKey(p.fullName || "") === name);
    const choice =
      links.find((l) => l.name === name && l.scope === scope) ??
      links.find((l) => l.name === name && l.scope === "*");
    const person = choice
      ? candidates.find((p) => p.id === choice.userId)
      : candidates.length === 1
        ? candidates[0]
        : null;
    if (person) {
      const roles = (grants[person.id] ??= []);
      if (!roles.includes(s.role)) roles.push(s.role);
    }
  }
  return grants;
}
export function fraction(v: string) {
  const m = v
    .trim()
    .replaceAll(",", ".")
    .match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
  return !!m && Number.isFinite(+m[2]) && +m[2] > 0 && +m[1] <= +m[2];
}
export function fieldError(
  board: Board,
  unit: string,
  k: string,
  v: string,
  admin: boolean,
  now = Date.now(),
) {
  if (v.length > 8000 || /^\s*=/.test(v)) return "Không nhập công thức hoặc nội dung quá dài.";
  if (!k.startsWith(unit + ":") && !(unit.startsWith("T:") && k.startsWith("F:")))
    return "Sai buổi hoặc bài.";
  const [field, code, ...rest] = k.startsWith("F:")
    ? k.slice(2).split(":")
    : k.slice(unit.length + 1).split(":");
  if (rest.length || !code) return "Sai định dạng ô.";
  if (unit.startsWith("D:")) {
    const d = unit.slice(2);
    if (d > dayVN(now)) return "Chưa đến ngày học.";
    if (!admin && (field === "att" ? d !== dayVN(now) : now >= Date.parse(d + "T16:00:00Z") + 86400000))
      return "Đã hết hạn chỉnh sửa.";
    if (field === "lesson" && /^[0-5]$/.test(code)) return "";
    if (board.members.includes(code)) {
      if (field === "daily") return "";
      if (field === "att") return !v || board.attendance.includes(v) ? "" : "Trạng thái không hợp lệ.";
    }
  } else if (board.members.includes(code)) {
    const t = board.tests.find((x) => x.id === unit.slice(2));
    if (t && k.startsWith("F:") && /^[C-I]$/.test(field)) return "";
    if (t && !k.startsWith("F:") && /^[0-3]$/.test(field) && +field < t.skills.length)
      return !v || fraction(v) ? "" : "Nhập điểm/tổng, ví dụ 4,5/9.";
  }
  return "Ô không thuộc lớp hoặc bài đã thay đổi.";
}
export function review(board: Board, unit: string, roster: Roster, admin: boolean, now = Date.now()) {
  const problems: string[] = [],
    skipped: string[] = [],
    included: string[] = [];
  const v = (k: string) => (board.values[k] || "").trim();
  const test = board.tests.find((t) => "T:" + t.id === unit);
  if (unit.startsWith("D:")) {
    if (fieldError(board, unit, unit + ":lesson:0", "", admin, now))
      problems.push("Buổi học ngoài thời hạn gửi.");
    if (!lessonFields.some((_, i) => v(unit + ":lesson:" + i))) problems.push("Chưa nhập báo bài.");
  } else if (!test) problems.push("Không tìm thấy bài kiểm tra.");
  for (const { code, name } of roster) {
    if (!board.members.includes(code)) {
      skipped.push(code);
      continue;
    }
    if (test) {
      const marks = test.skills.map((_, i) => v(unit + ":" + i + ":" + code));
      if (!marks.some(Boolean)) {
        skipped.push(code);
        continue;
      }
      if (marks.some((m) => m && !fraction(m))) problems.push(name + ": điểm không hợp lệ.");
      if (!v("F:H:" + code) || !v("F:I:" + code))
        problems.push(name + ": thiếu hướng cải thiện hoặc tổng quan (H/I).");
    } else {
      if (!board.attendance.includes(v(unit + ":att:" + code))) problems.push(name + ": chưa điểm danh.");
      if (board.dailyRequired && !v(unit + ":daily:" + code)) problems.push(name + ": chưa nhập Daily.");
    }
    included.push(code);
  }
  if (!included.length) problems.push("Không có học viên đủ điều kiện.");
  return {
    included,
    skipped: [...new Set([...skipped, ...board.excluded])],
    problems,
    zalo: !!test || board.zalo,
  };
}
export function scheduleTime(schedule: string, date: string) {
  const w = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][new Date(date + "T00:00:00Z").getUTCDay()];
  for (const m of schedule
    .toUpperCase()
    .matchAll(
      /\b((?:T[2-7]|CN)(?:\s*[-,\/&+]\s*(?:T[2-7]|CN))*)\s*:?\s*([01]?\d|2[0-3])[:H]([0-5]\d)/g,
    )) {
    if (m[1].includes(w)) return m[2].padStart(2, "0") + ":" + m[3];
  }
  return "";
}
