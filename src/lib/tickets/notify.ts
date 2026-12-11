import "server-only";
import { escapeHtml, sendMail } from "@/lib/mail";
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  type TicketPriorityValue,
} from "@/lib/tickets/constants";

function splitEmails(raw: string | undefined, fallback: string): string[] {
  return (raw?.trim() || fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** All new tickets + review transitions → Ops Gmail (override via env). */
const ALL_TICKET_NOTIFY_TO = splitEmails(
  process.env.TICKET_NOTIFY_EMAIL,
  "wewineduca@gmail.com",
);

/** Review / waiting-for-approval — same Ops inbox by default (not admin@). */
const REVIEW_NOTIFY_TO = splitEmails(
  process.env.TICKET_REVIEW_NOTIFY_EMAIL,
  "wewineduca@gmail.com",
);

/** Urgent-only alerts — admin@wewin.edu.vn by default (comma-separated OK). */
const URGENT_NOTIFY_TO = splitEmails(
  process.env.TICKET_URGENT_NOTIFY_EMAILS,
  "admin@wewin.edu.vn",
);

export type TicketReviewMailData = {
  code: string;
  title: string;
  system: string;
  team: string;
  branch: string;
  reporterName: string;
  priority: string;
  owner: string | null;
  resolution: string | null;
  actorName: string;
};

export type TicketNewMailData = {
  code: string;
  title: string;
  system: string;
  team: string;
  branch: string;
  reporterName: string;
  priority: string;
  description: string;
};

export type TicketUrgentMailData = {
  code: string;
  title: string;
  system: string;
  team: string;
  branch: string;
  reporterName: string;
  description: string;
};

function adminOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") ||
    "https://admin.wewin.edu.vn"
  );
}

function ticketTable(rows: [string, string][]): string {
  return `<table style="border-collapse:collapse;width:100%;max-width:560px">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:6px 10px;border:1px solid #e4e4e7;background:#fafafa;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:6px 10px;border:1px solid #e4e4e7;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`,
  )
  .join("\n")}
</table>`;
}

/** Email Ops that a new bug ticket was filed (every priority). */
export async function notifyNewTicket(t: TicketNewMailData) {
  if (!ALL_TICKET_NOTIFY_TO.length) return false;
  const link = `${adminOrigin()}/tickets?tab=bugs`;
  const priority =
    PRIORITY_LABEL[t.priority as TicketPriorityValue] ?? t.priority;
  const rows: [string, string][] = [
    ["Mã ticket", t.code],
    ["Tiêu đề", t.title],
    ["Hệ thống", t.system],
    ["Team / Chi nhánh", `${t.team} · ${t.branch}`],
    ["Người báo", t.reporterName],
    ["Mức độ ưu tiên", priority],
    ["Hiện trạng / mô tả", t.description],
  ];

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#18181b">
<p>Ticket mới vừa được gửi trên Admin Panel.</p>
${ticketTable(rows)}
<p><a href="${escapeHtml(link)}">Mở trang Ticket</a></p>
</div>`;

  const text = [
    "Ticket mới vừa được gửi trên Admin Panel.",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    `Mở trang Ticket: ${link}`,
  ].join("\n");

  const urgentPrefix = t.priority === "urgent" ? "[Khẩn cấp] " : "";
  return sendMail({
    to: ALL_TICKET_NOTIFY_TO,
    subject: `${urgentPrefix}[Ticket] ${t.code} – ${t.title}`
      .replace(/[\r\n]+/g, " ")
      .slice(0, 180),
    html,
    text,
  });
}

/** Email that a ticket was moved to "Xem xét / đợi duyệt". */
export async function notifyTicketReview(t: TicketReviewMailData) {
  if (!REVIEW_NOTIFY_TO.length) return false;
  const priority =
    PRIORITY_LABEL[t.priority as TicketPriorityValue] ?? t.priority;
  const status = STATUS_LABEL.review;
  const link = `${adminOrigin()}/tickets?tab=all`;

  const rows: [string, string][] = [
    ["Mã ticket", t.code],
    ["Tiêu đề", t.title],
    ["Hệ thống", t.system],
    ["Team / Chi nhánh", `${t.team} · ${t.branch}`],
    ["Người báo", t.reporterName],
    ["Mức độ ưu tiên", priority],
    ["Người phụ trách", t.owner || "Chưa phân công"],
    ["Trạng thái", status],
    ["Cập nhật bởi", t.actorName],
    ["Ghi chú xử lý", t.resolution || "—"],
  ];

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#18181b">
<p>Ticket <strong>${escapeHtml(t.code)}</strong> vừa được chuyển sang trạng thái <strong>${escapeHtml(status)}</strong>.</p>
${ticketTable(rows)}
<p><a href="${escapeHtml(link)}">Mở trang Ticket để duyệt</a></p>
</div>`;

  const text = [
    `Ticket ${t.code} vừa được chuyển sang trạng thái "${status}".`,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    `Mở trang Ticket: ${link}`,
  ].join("\n");

  return sendMail({
    to: REVIEW_NOTIFY_TO,
    subject: `[Ticket] ${t.code} cần xem xét / duyệt – ${t.title}`
      .replace(/[\r\n]+/g, " ")
      .slice(0, 180),
    html,
    text,
  });
}

/**
 * Extra alert for admin@ when a new ticket is Khẩn cấp.
 * Ops (wewineduca) already receives every ticket via notifyNewTicket.
 */
export async function notifyUrgentTicket(t: TicketUrgentMailData) {
  if (!URGENT_NOTIFY_TO.length) return false;
  const link = `${adminOrigin()}/tickets?tab=bugs`;
  const priority = PRIORITY_LABEL.urgent;
  const rows: [string, string][] = [
    ["Mã ticket", t.code],
    ["Tiêu đề", t.title],
    ["Hệ thống", t.system],
    ["Team / Chi nhánh", `${t.team} · ${t.branch}`],
    ["Người báo", t.reporterName],
    ["Mức độ ưu tiên", priority],
    ["Hiện trạng / mô tả", t.description],
  ];

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#18181b">
<p><strong>Ticket khẩn cấp mới</strong> vừa được gửi trên Admin Panel.</p>
${ticketTable(rows)}
<p><a href="${escapeHtml(link)}">Mở trang Ticket</a></p>
</div>`;

  const text = [
    "Ticket khẩn cấp mới vừa được gửi trên Admin Panel.",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    `Mở trang Ticket: ${link}`,
  ].join("\n");

  return sendMail({
    to: URGENT_NOTIFY_TO,
    subject: `[Khẩn cấp] ${t.code} – ${t.title}`
      .replace(/[\r\n]+/g, " ")
      .slice(0, 180),
    html,
    text,
  });
}
