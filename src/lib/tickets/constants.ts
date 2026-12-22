/** Shared (client + server) constants for IT Help Desk tickets. */

export const TICKET_TEAMS = [
  "Academic",
  "Sales",
  "Marketing",
  "IT",
  "Kế toán / HR",
] as const;

export const TICKET_BRANCHES = ["NTL", "XVNT", "Toàn hệ thống"] as const;

/**
 * Systems / apps for bug & feature forms.
 */
export const TICKET_SYSTEMS = [
  "IELTS",
  "Placement Test",
  "Cambridge",
  "TOEIC",
  "VSTEP",
  "DailyTalk",
  "Chinese",
  "Sale Pipeline",
  "Lịch Làm Việc",
  "Gameslib (Kid)",
  "Elearning (Global Success)",
  "Admin Panel",
  "Báo Bài",
  "Khác",
] as const;

export type TicketSystemValue = (typeof TICKET_SYSTEMS)[number];

export const TICKET_STATUSES = [
  "open",
  "review",
  "fixed",
  "user_error",
] as const;

export const TICKET_PRIORITIES = ["normal", "high", "urgent"] as const;

/** Fixed IT owners for triage dropdown (stored on BugTicket.owner). */
export const TICKET_OWNERS = ["Nhàn", "Tín"] as const;

export type TicketStatusValue = (typeof TICKET_STATUSES)[number];
export type TicketPriorityValue = (typeof TICKET_PRIORITIES)[number];
export type TicketOwnerValue = (typeof TICKET_OWNERS)[number];

export const STATUS_LABEL: Record<TicketStatusValue, string> = {
  open: "Chưa fix",
  review: "Xem xét / đợi duyệt",
  fixed: "Fix rồi",
  user_error: "Lỗi của user",
};

/** Tailwind classes for status pills. */
export const STATUS_TONE: Record<TicketStatusValue, string> = {
  open: "bg-rose-50 text-rose-700",
  review: "bg-amber-50 text-amber-800",
  fixed: "bg-emerald-50 text-emerald-700",
  user_error: "bg-zinc-100 text-zinc-600",
};

export const PRIORITY_LABEL: Record<TicketPriorityValue, string> = {
  normal: "Bình thường",
  high: "Cao",
  urgent: "Khẩn cấp",
};

/** Tailwind classes for bug-ticket row backgrounds by priority. */
export const PRIORITY_ROW_TONE: Record<TicketPriorityValue, string> = {
  normal: "bg-sky-50 hover:bg-sky-100/80",
  high: "bg-pink-50 hover:bg-pink-100/80",
  urgent: "bg-red-200 hover:bg-red-300/90",
};

/** Swatch colors for the priority legend. */
export const PRIORITY_SWATCH: Record<TicketPriorityValue, string> = {
  normal: "bg-sky-200",
  high: "bg-pink-300",
  urgent: "bg-red-500",
};

/** Statuses that must carry a resolution note (set by IT). */
export const STATUSES_NEED_NOTE: readonly TicketStatusValue[] = [
  "review",
  "fixed",
  "user_error",
];

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** A ticket may carry up to this many screenshot photos. */
export const MAX_PHOTOS = 5;
export const MAX_PHOTOS_BYTES = MAX_PHOTOS * MAX_PHOTO_BYTES;
export const PHOTO_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export const BUG_PAGE_SIZE = 25;

/** Machine-readable error code -> short Vietnamese message for the UI. */
export const TICKET_ERROR_MESSAGES: Record<string, string> = {
  TITLE_REQUIRED: "Vui lòng nhập tiêu đề lỗi.",
  TITLE_TOO_LONG: "Tiêu đề tối đa 160 ký tự.",
  SYSTEM_REQUIRED: "Vui lòng chọn hệ thống / ứng dụng.",
  SYSTEM_INVALID: "Hệ thống / ứng dụng không hợp lệ.",
  SYSTEM_TOO_LONG: "Tên hệ thống tối đa 80 ký tự.",
  TEAM_INVALID: "Team không hợp lệ.",
  BRANCH_INVALID: "Chi nhánh không hợp lệ.",
  PRIORITY_INVALID: "Mức độ ưu tiên không hợp lệ.",
  STATUS_INVALID: "Trạng thái không hợp lệ.",
  DESCRIPTION_REQUIRED: "Vui lòng mô tả hiện trạng / bước tái hiện lỗi.",
  DESCRIPTION_TOO_LONG: "Nội dung tối đa 4000 ký tự.",
  OWNER_TOO_LONG: "Tên người phụ trách tối đa 100 ký tự.",
  OWNER_INVALID: "IT phụ trách không hợp lệ.",
  RESOLUTION_REQUIRED: "Vui lòng ghi rõ tình trạng xử lý.",
  RESOLUTION_TOO_LONG: "Ghi chú xử lý tối đa 4000 ký tự.",
  VERSION_TOO_LONG: "Phiên bản tối đa 32 ký tự.",
  DATE_INVALID: "Ngày không hợp lệ.",
  URL_INVALID: "Link phải bắt đầu bằng https://",
  URL_TOO_LONG: "Link tối đa 500 ký tự.",
  PHOTO_REQUIRED: "Vui lòng đính kèm ảnh lỗi.",
  PHOTO_TOO_LARGE: "Mỗi ảnh tối đa 2 MB.",
  PHOTOS_TOO_MANY: "Tối đa 5 ảnh.",
  PHOTO_TYPE_INVALID: "Chỉ nhận ảnh PNG, JPG, WEBP hoặc GIF.",
  LOGIN_REQUIRED: "Phiên đăng nhập đã hết hạn.",
  FORBIDDEN_ROLE: "Bạn không có quyền thực hiện thao tác này.",
  ADMIN_REQUIRED: "Chỉ IT (Admin) mới thực hiện được thao tác này.",
  NOT_FOUND: "Không tìm thấy dữ liệu.",
  RATE_LIMITED: "Bạn thao tác quá nhanh, vui lòng thử lại sau.",
  INVALID_INPUT: "Dữ liệu không hợp lệ.",
  SERVER_ERROR: "Có lỗi hệ thống, vui lòng thử lại.",
};

export function ticketErrorMessage(code: string | undefined | null): string {
  if (!code) return TICKET_ERROR_MESSAGES.SERVER_ERROR;
  return TICKET_ERROR_MESSAGES[code] ?? TICKET_ERROR_MESSAGES.SERVER_ERROR;
}
