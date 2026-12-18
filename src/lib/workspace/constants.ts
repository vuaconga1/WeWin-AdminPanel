export const WORKSPACE_STATUS = {
  todo: "Chưa bắt đầu",
  doing: "Đang làm",
  blocked: "Đang vướng",
  done: "Hoàn thành",
} as const;

export const WORKSPACE_PRIORITY = {
  normal: "Bình thường",
  high: "Cao",
  urgent: "Khẩn",
} as const;

/** Fixed HR directory teams — one person may belong to several. */
export const HR_TEAM_OPTIONS = [
  "sale NTL",
  "sale XVNT",
  "Leader",
  "Kế toán",
  "ACA",
  "IT",
  "Marketing",
] as const;

/**
 * Job titles from WeWIN HR sheet (Bảng thông tin nhân viên).
 * Single choice — separate from Team HR (department / multi-select).
 */
export const HR_POSITION_OPTIONS = [
  "OFFICE MANAGER",
  "OFFICE ADMIN",
  "ADMINISTRATIVE STAFF",
  "EDUCATION CONSULTANT",
  "Educational Consultant",
  "ACADEMIC MANAGER",
  "ACADEMIC COORDINATOR",
  "ACADEMIC COORDINATOR B2B",
  "Teacher - Giáo viên",
  "TA - Trợ giảng",
  "TA - Thực tập sinh",
  "Sales",
  "Marketing",
  "IT",
] as const;

export type HrTeamOption = (typeof HR_TEAM_OPTIONS)[number];
export type HrPositionOption = (typeof HR_POSITION_OPTIONS)[number];
export type WorkspaceStatusKey = keyof typeof WORKSPACE_STATUS;
export type WorkspacePriorityKey = keyof typeof WORKSPACE_PRIORITY;

export function normalizeHrPosition(value: string): string {
  const key = String(value || "").trim();
  if (!key) return "";
  return (HR_POSITION_OPTIONS as readonly string[]).includes(key) ? key : "";
}

export function normalizeHrTeams(values: readonly string[]): HrTeamOption[] {
  const allowed = new Set<string>(HR_TEAM_OPTIONS);
  const out: HrTeamOption[] = [];
  for (const value of values) {
    const key = String(value || "").trim();
    if (!allowed.has(key)) continue;
    if (!out.includes(key as HrTeamOption)) out.push(key as HrTeamOption);
  }
  return HR_TEAM_OPTIONS.filter((opt) => out.includes(opt));
}

export function formatHrTeams(values: readonly string[]): string {
  const teams = normalizeHrTeams(values);
  return teams.length ? teams.join(", ") : "—";
}

export const ZONE = "Asia/Ho_Chi_Minh";

export function vnToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: ZONE }).format(new Date());
}

export function normalizeVi(value: string): string {
  return String(value || "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ");
}

export function normalizeEmail(value: string): string {
  return String(value || "").trim().toLowerCase();
}

export function isoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function taskDeadline(due: string, dueTime?: string | null): number {
  return new Date(`${due}T${dueTime || "23:59:59.999"}+07:00`).getTime();
}
export function scheduledTaskStatus(task: { status: "todo" | "doing" | "blocked" | "done"; start: string; due: string; dueTime?: string | null; submittedAt?: string | Date | null }, now = Date.now()) {
  if (task.status === "done") return "done" as const;
  const reference = task.submittedAt ? new Date(task.submittedAt).getTime() : now;
  if (reference > taskDeadline(task.due, task.dueTime)) return "blocked" as const;
  return now < new Date(`${task.start}T00:00:00+07:00`).getTime() ? "todo" as const : "doing" as const;
}
