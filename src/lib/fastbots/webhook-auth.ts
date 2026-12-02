import "server-only";
import { timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function getFastbotsWebhookSecret(): string | null {
  const secret = process.env.FASTBOTS_WEBHOOK_SECRET?.trim();
  return secret && secret.length >= 16 ? secret : null;
}

export function getFastbotsDashboardUrl(): string {
  return (
    process.env.FASTBOTS_DASHBOARD_URL?.trim() ||
    "https://app.fastbots.ai/"
  );
}

/**
 * Public origin of this Admin Panel (production: https://admin.wewin.edu.vn).
 * Falls back to the production domain when NEXT_PUBLIC_ADMIN_ORIGIN is unset
 * or invalid. Local dev sets it to http://localhost:3000.
 */
export function getAdminOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // fall through to production default
    }
  }
  return "https://admin.wewin.edu.vn";
}

/**
 * Absolute Fastbots webhook URL on the Admin Panel.
 * Use this exact URL (plus `?secret=<secret>`) for BOTH
 * "Contact Created" and "Contact Updated" in Fastbots → Contacts →
 * Contact Settings. Do NOT point it at ielts.wewin.edu.vn — that lands
 * in the IELTS DB, not the Admin Panel Chat History.
 */
export function getFastbotsWebhookUrl(): string {
  return `${getAdminOrigin()}/api/webhooks/fastbots`;
}

/**
 * Accept secret via:
 * - Authorization: Bearer <secret>
 * - X-Fastbots-Secret header
 * - ?secret= or ?token= query (Fastbots UI only supports Endpoint URL)
 */
export function verifyFastbotsWebhookRequest(request: Request): boolean {
  const secret = getFastbotsWebhookSecret();
  if (!secret) return false;

  const auth = request.headers.get("authorization")?.trim() || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token && safeEqual(token, secret)) return true;
  }

  const headerSecret = request.headers.get("x-fastbots-secret")?.trim() || "";
  if (headerSecret && safeEqual(headerSecret, secret)) return true;

  try {
    const url = new URL(request.url);
    const fromQuery =
      url.searchParams.get("secret")?.trim() ||
      url.searchParams.get("token")?.trim() ||
      "";
    if (fromQuery && safeEqual(fromQuery, secret)) return true;
  } catch {
    // ignore invalid URL
  }

  return false;
}
