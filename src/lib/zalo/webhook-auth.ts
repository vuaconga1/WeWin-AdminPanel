import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { getZaloAppSecret, getZaloServerConfig } from "@/lib/zalo/config";

/**
 * OA webhook Secret Key from Zalo Developers (OA → Webhook / API).
 * Required for X-ZEvent-Signature — App Secret is NOT the webhook key.
 */
export function getZaloOaSecretKey(): string | null {
  const oaSecret = (process.env.ZALO_OA_SECRET_KEY || "").trim();
  return oaSecret.length > 0 ? oaSecret : null;
}

/**
 * Secrets to try when verifying webhook MAC.
 * Zalo docs: mac = sha256(appId + rawBody + timestamp + OAsecretKey).
 * Also try App Secret as legacy fallback if both are set.
 */
export function getZaloWebhookSecrets(): string[] {
  const out: string[] = [];
  const oa = getZaloOaSecretKey();
  const app = getZaloAppSecret();
  if (oa) out.push(oa);
  if (app && app !== oa) out.push(app);
  return out;
}

/** @deprecated Prefer getZaloOaSecretKey / getZaloWebhookSecrets */
export function getZaloWebhookSecret(): string | null {
  return getZaloOaSecretKey() || getZaloAppSecret();
}

function macMatches(opts: {
  appId: string;
  rawBody: Buffer;
  timestamp: string;
  secret: string;
  macHex: string;
}): boolean {
  const expected = createHash("sha256")
    .update(opts.appId, "utf8")
    .update(opts.rawBody)
    .update(opts.timestamp, "utf8")
    .update(opts.secret, "utf8")
    .digest();

  try {
    const provided = Buffer.from(opts.macHex, "hex");
    if (provided.length !== expected.length) return false;
    return timingSafeEqual(provided, expected);
  } catch {
    return false;
  }
}

/**
 * Verify X-ZEvent-Signature: mac = sha256(appId + rawBody + timestamp + OAsecretKey)
 * Uses original raw body bytes (do not re-serialize JSON).
 */
export function verifyZaloWebhookSignature(opts: {
  rawBody: Buffer;
  signatureHeader: string | null;
  timestamp: string;
}): boolean {
  const cfg = getZaloServerConfig();
  const secrets = getZaloWebhookSecrets();
  if (!cfg.appId || secrets.length === 0) return false;

  const header = (opts.signatureHeader || "").trim();
  const macHex = header.startsWith("mac=") ? header.slice(4) : header;
  if (!/^[a-fA-F0-9]{64}$/.test(macHex)) return false;
  if (!opts.timestamp) return false;

  for (const secret of secrets) {
    if (
      macMatches({
        appId: cfg.appId,
        rawBody: opts.rawBody,
        timestamp: opts.timestamp,
        secret,
        macHex,
      })
    ) {
      return true;
    }
  }
  return false;
}
