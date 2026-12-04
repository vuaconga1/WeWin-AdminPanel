import "server-only";
import { escapeHtml, sendMail } from "@/lib/mail";
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  type TicketPriorityValue,
} from "@/lib/tickets/constants";

/** Recipient of "review / waiting for approval" notifications. */
const REVIEW_NOTIFY_TO =
  process.env.TICKET_REVIEW_NOTIFY_EMAIL?.trim() || "admin@wewin.edu.vn";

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

function adminOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") ||
    "https://admin.wewin.edu.vn"
  );
}

/** Email admin@wewin.edu.vn that a ticket was moved to "Xem xét / đợi duyệt". */
export async function notifyTicketReview(t: TicketReviewMailData) {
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
<table style="border-collapse:collapse;width:100%;max-width:560px">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:6px 10px;border:1px solid #e4e4e7;background:#fafafa;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:6px 10px;border:1px solid #e4e4e7;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`,
  )
  .join("\n")}
</table>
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
