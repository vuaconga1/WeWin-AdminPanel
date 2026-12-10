import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { getZaloAppSecret, getZaloServerConfig } from "@/lib/zalo/config";

/**
 * Webhook signature secret.
 * Prefer ZALO_OA_SECRET_KEY (OA webhook secret); fall back to app secret.
 */
export function getZaloWebhookSecret(): string | null {
  const oaSecret = (process.env.ZALO_OA_SECRET_KEY || "").trim();
  if (oaSecret) return oaSecret;
  return getZaloAppSecret();
}

/**
 * Verify X-ZEvent-Signature: mac = sha256(appId + rawBody + timestamp + secret)
 * Uses original raw body bytes (do not re-serialize JSON).
 */
export function verifyZaloWebhookSignature(opts: {
  rawBody: Buffer;
  signatureHeader: string | null;
  timestamp: string;
}): boolean {
  const cfg = getZaloServerConfig();
  const secret = getZaloWebhookSecret();
  if (!cfg.appId || !secret) return false;
  const header = (opts.signatureHeader || "").trim();
  const macHex = header.startsWith("mac=") ? header.slice(4) : header;
  if (!/^[a-fA-F0-9]{64}$/.test(macHex)) return false;

  const expected = createHash("sha256")
    .update(cfg.appId, "utf8")
    .update(opts.rawBody)
    .update(opts.timestamp, "utf8")
    .update(secret, "utf8")
    .digest();

  try {
    const provided = Buffer.from(macHex, "hex");
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(provided, expected);
  } catch {
    return false;
  }
}
