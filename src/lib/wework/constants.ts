export const ZONE = "Asia/Ho_Chi_Minh";
export const LIST_TAKE = 80;
export const MAX_ASSIGNEES = 100;
export const MAX_FOLLOWERS = 50;
export const MAX_DELEGATES = 10;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_FILE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export function vnToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: ZONE }).format(new Date());
}

export function normalizeEmail(value: string): string {
  return String(value || "").trim().toLowerCase();
}

export function isoDateOnly(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : "";
}

export function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function taskDeadline(due: string, dueTime?: string | null): number {
  return new Date(`${due}T${dueTime || "23:59:59.999"}+07:00`).getTime();
}

export type DerivedState =
  | "todo"
  | "doing"
  | "review"
  | "done"
  | "done-late"
  | "failed"
  | "overdue";

export function derivedTaskState(task: {
  status: "open" | "review" | "done" | "failed";
  start: string;
  due: string;
  dueTime?: string | null;
  submittedAt?: string | Date | null;
  completedAt?: string | Date | null;
}, now = Date.now()): DerivedState {
  if (task.status === "failed") return "failed";
  if (task.status === "done") {
    if (task.due && task.completedAt) {
      const doneAt = new Date(task.completedAt).getTime();
      const onTimeRef = task.submittedAt ? new Date(task.submittedAt).getTime() : doneAt;
      if (onTimeRef > taskDeadline(task.due, task.dueTime)) return "done-late";
    }
    return "done";
  }
  if (task.status === "review") return "review";
  const reference = task.submittedAt ? new Date(task.submittedAt).getTime() : now;
  if (task.due && reference > taskDeadline(task.due, task.dueTime)) return "overdue";
  if (task.start && now < new Date(`${task.start}T00:00:00+07:00`).getTime()) return "todo";
  return "doing";
}

export const STATE_LABEL: Record<DerivedState, string> = {
  todo: "Cần làm",
  doing: "Đang làm",
  review: "Chờ đánh giá",
  done: "Hoàn thành",
  "done-late": "Hoàn thành muộn",
  failed: "Thất bại",
  overdue: "Quá hạn",
};

export function addCadence(from: Date, cadence: "week" | "month" | "quarter" | "year"): Date {
  const next = new Date(from);
  if (cadence === "week") next.setUTCDate(next.getUTCDate() + 7);
  else if (cadence === "month") next.setUTCMonth(next.getUTCMonth() + 1);
  else if (cadence === "quarter") next.setUTCMonth(next.getUTCMonth() + 3);
  else next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next;
}

export function periodKey(date: Date, cadence: "week" | "month" | "quarter" | "year"): string {
  const iso = date.toISOString().slice(0, 10);
  if (cadence === "week") return iso;
  if (cadence === "month") return iso.slice(0, 7);
  if (cadence === "quarter") {
    const month = date.getUTCMonth();
    return `${date.getUTCFullYear()}-Q${Math.floor(month / 3) + 1}`;
  }
  return String(date.getUTCFullYear());
}
