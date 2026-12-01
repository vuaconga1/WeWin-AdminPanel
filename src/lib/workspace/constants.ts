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

export type WorkspaceStatusKey = keyof typeof WORKSPACE_STATUS;
export type WorkspacePriorityKey = keyof typeof WORKSPACE_PRIORITY;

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
