import "server-only";
import { INVOICE_FIELDS, INVOICE_LABELS } from "@/lib/invoice/invoice";
import { COURSE_LABELS, type RegistrationInfo } from "@/lib/invoice/registration";
import { deliverMail, escapeHtml } from "@/lib/mail";

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** "HH:MM DD/MM/YYYY" in Vietnam time. */
function formatVnDateTime(at: Date): string {
  const iso = new Date(+at + VN_OFFSET_MS).toISOString();
  return `${iso.slice(11, 16)} ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function invoiceRecipient(): string {
  return process.env.INVOICE_NOTIFY_EMAIL?.trim() || "backoffice@wewin.edu.vn";
}

function rows(info: RegistrationInfo, submittedAt: Date): [string, string][] {
  return [
    ["Tên hóa đơn", info.invoiceName || "—"],
    [COURSE_LABELS.studentName, info.studentName],
    [COURSE_LABELS.className, info.className],
    [COURSE_LABELS.branch, info.branch],
    [COURSE_LABELS.invoiceContent, info.invoiceContent],
    ...INVOICE_FIELDS.map((f): [string, string] => [INVOICE_LABELS[f], info.billing[f] || "—"]),
    ["Gửi lúc", formatVnDateTime(submittedAt)],
  ];
}

/**
 * Who receives a new public invoice request: the office mailbox plus the staff mailbox.
 * Override with REGISTRATION_NOTIFY_EMAIL (comma-separated).
 */
export function registrationRecipients(): string[] {
  const override = process.env.REGISTRATION_NOTIFY_EMAIL?.trim();
  const list = override
    ? override.split(",").map((r) => r.trim())
    : [invoiceRecipient(), "zztinszzu@gmail.com"];
  return [...new Set(list.filter((r) => /.+@.+\..+/.test(r)))];
}

/** Emails a new e-invoice request to the office + staff mailboxes. */
export async function sendRegistrationToOffice(info: RegistrationInfo): Promise<boolean> {
  const recipients = registrationRecipients();
  if (!recipients.length) return false;

  const list = rows(info, new Date());
  const text = [
    "Xuất hóa đơn các khóa học tại WeWIN mới (từ wewin.edu.vn):",
    "",
    ...list.map(([k, v]) => `${k}: ${v}`),
  ].join("\n");
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f4f7fb;font-family:system-ui,-apple-system,sans-serif;">
<div style="max-width:560px;margin:0 auto;padding:28px 24px;background:#fff;border-radius:12px;">
<p style="margin:0 0 16px;font-size:13px;font-weight:700;letter-spacing:0.06em;color:#0d1b3e;">WEWIN · XUẤT HÓA ĐƠN</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;color:#1a2b4a;">
${list
  .map(
    ([k, v]) =>
      `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;width:38%;">${escapeHtml(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;font-weight:600;">${escapeHtml(v)}</td></tr>`,
  )
  .join("")}
</table></div></body></html>`;

  const status = await deliverMail({
    to: recipients,
    subject: `[WeWIN] Xuất hóa đơn · ${info.billing.fullName}`,
    text,
    html,
    replyTo: info.billing.email,
  });
  return status === "accepted";
}
