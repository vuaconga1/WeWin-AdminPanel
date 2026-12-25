export const WORKSPACE_STATUS = {
  todo: "Chưa bắt đầu",
  doing: "Đang làm",
  blocked: "Đang vướng",
  done: "Hoàn thành",
} as const;

export const WORKSPACE_KANBAN_COLUMNS = {
  todo: "Chưa bắt đầu",
  doing: "Đang thực hiện",
  blocked: "Đang vướng",
  review: "Chờ duyệt",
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
export type WorkspaceKanbanColumnKey = keyof typeof WORKSPACE_KANBAN_COLUMNS;
export type WorkspacePriorityKey = keyof typeof WORKSPACE_PRIORITY;

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Quick background presets for project cards (any #RRGGBB color is supported). */
export const PROJECT_COLOR_SWATCHES = [
  { hex: "#FFFFFF", label: "Trắng (mặc định)" },
  { hex: "#F1F5F9", label: "Xám nhạt" },
  { hex: "#EFF6FF", label: "Xanh dương nhạt" },
  { hex: "#DBEAFE", label: "Xanh da trời" },
  { hex: "#ECFEFF", label: "Xanh ngọc nhạt" },
  { hex: "#DCFCE7", label: "Xanh lá nhạt" },
  { hex: "#FEF9C3", label: "Vàng nhạt" },
  { hex: "#FFEDD5", label: "Cam nhạt" },
  { hex: "#FFE4E6", label: "Hồng đỏ nhạt" },
  { hex: "#F3E8FF", label: "Tím nhạt" },
  { hex: "#FCE7F3", label: "Hồng nhạt" },
  { hex: "#0D1B3E", label: "Xanh navy" },
] as const;

export function normalizeHexColor(value: string | null | undefined): string | null {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const withHash = raw.startsWith("#") ? raw : `#${raw}`;
  if (!HEX_COLOR_RE.test(withHash)) return null;
  return withHash.toUpperCase();
}

/** Returns true when white/light text has better contrast on the given hex color. */
export function isDarkHexColor(hex: string | null | undefined): boolean {
  const norm = normalizeHexColor(hex);
  if (!norm) return false;
  const r = Number.parseInt(norm.slice(1, 3), 16) / 255;
  const g = Number.parseInt(norm.slice(3, 5), 16) / 255;
  const b = Number.parseInt(norm.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance < 0.3;
}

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

export function isTaskOverdue(
  task: {
    status: "todo" | "doing" | "blocked" | "done";
    due: string;
    dueTime?: string | null;
    submittedAt?: string | Date | null;
  },
  now = Date.now(),
): boolean {
  if (task.status === "done") return false;
  const reference = task.submittedAt ? new Date(task.submittedAt).getTime() : now;
  return reference > taskDeadline(task.due, task.dueTime);
}

export function isTaskDueToday(
  task: {
    status: "todo" | "doing" | "blocked" | "done";
    due: string;
    submittedAt?: string | Date | null;
  },
  today: string,
): boolean {
  return task.status !== "done" && !task.submittedAt && Boolean(task.due) && task.due === today;
}

export function isTaskOnTime(task: {
  status: "todo" | "doing" | "blocked" | "done";
  due: string;
  dueTime?: string | null;
  submittedAt?: string | Date | null;
  completedAt?: string | Date | null;
}): boolean {
  if (task.status !== "done") return false;
  const finished = task.submittedAt || task.completedAt;
  if (!finished) return false;
  return new Date(finished).getTime() <= taskDeadline(task.due, task.dueTime);
}

export function taskKanbanColumn(task: {
  status: "todo" | "doing" | "blocked" | "done";
  submittedAt?: string | Date | null;
}): WorkspaceKanbanColumnKey {
  if (task.status === "done") return "done";
  if (task.submittedAt) return "review";
  return task.status;
}

/** Every selected department gets its own reporting bucket; falls back to legacy teamId. */
export function taskReportDepartments(
  task: { notificationTeams?: readonly string[]; teamId: string },
  teams: ReadonlyArray<{ id: string; name: string }>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of task.notificationTeams || []) {
    const name = String(raw || "").trim();
    const key = normalizeVi(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  if (out.length) return out;
  const fallback = teams.find((t) => t.id === task.teamId)?.name?.trim();
  return fallback ? [fallback] : [];
}

/** @deprecated Legacy schedule-derived status retained for backwards compatibility checks. */
export function scheduledTaskStatus(task: { status: "todo" | "doing" | "blocked" | "done"; start: string; due: string; dueTime?: string | null; submittedAt?: string | Date | null }, now = Date.now()) {
  if (task.status === "done") return "done" as const;
  const reference = task.submittedAt ? new Date(task.submittedAt).getTime() : now;
  if (reference > taskDeadline(task.due, task.dueTime)) return "blocked" as const;
  return now < new Date(`${task.start}T00:00:00+07:00`).getTime() ? "todo" as const : "doing" as const;
}
