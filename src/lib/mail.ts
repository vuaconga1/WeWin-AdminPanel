import "server-only";

/**
 * Minimal transactional mailer (Resend REST API, no extra dependency).
 *
 * Env:
 *  - RESEND_API_KEY  (required to actually send; without it mail is skipped)
 *  - MAIL_FROM       (e.g. "WeWIN Admin <no-reply@wewin.edu.vn>", domain must be verified in Resend)
 */

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 8000;

export type MailInput = {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
  /** Optional Reply-To so staff can answer the sender directly. */
  replyTo?: string;
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Best-effort send. Never throws; returns whether the provider accepted it. */
export async function sendMail(input: MailInput): Promise<boolean> {
  return (await deliverMail(input)) === "accepted";
}

export async function deliverMail(input: MailInput): Promise<"accepted" | "retry" | "rejected"> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[mail] RESEND_API_KEY is not set; email skipped.");
    return "retry";
  }
  const from =
    process.env.MAIL_FROM?.trim() || "WeWIN Admin <no-reply@wewin.edu.vn>";

  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(input.to) ? input.to : [input.to],
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
        subject: input.subject.slice(0, 200),
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("[mail] provider rejected message", res.status);
      return res.status === 429 || res.status >= 500 ? "retry" : "rejected";
    }
    return "accepted";
  } catch (err) {
    console.error("[mail] send failed", err instanceof Error ? err.message : err);
    return "retry";
  }
}
