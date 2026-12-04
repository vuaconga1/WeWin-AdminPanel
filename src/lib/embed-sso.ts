import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { ProductId } from "@/lib/products";
import { getProductPublicSiteUrl } from "@/lib/products";

export const EMBED_SSO_TTL_MS = 90_000;

export type EmbedSsoPayload = {
  product: ProductId;
  exp: number;
  nonce: string;
  username: string;
  email: string | null;
  role: "ADMIN";
};

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function hubApiKeyOrNull(): string | null {
  const key = process.env.WEWIN_HUB_API_KEY?.trim();
  return key && key.length >= 16 ? key : null;
}

export function mintEmbedSsoToken(
  input: {
    product: ProductId;
    username: string;
    email: string | null;
  },
  secret: string,
  now = Date.now(),
): string {
  const body: EmbedSsoPayload = {
    product: input.product,
    exp: now + EMBED_SSO_TTL_MS,
    nonce: randomBytes(16).toString("hex"),
    username: input.username,
    email: input.email,
    role: "ADMIN",
  };
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${payload}.${signPayload(payload, secret)}`;
}

export function verifyEmbedSsoToken(
  token: string,
  product: ProductId,
  secret: string,
  now = Date.now(),
): EmbedSsoPayload | null {
  if (!token || token.length > 4096 || !secret) return null;
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra) return null;
  if (!safeEqual(signPayload(payload, secret), sig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as EmbedSsoPayload;
    if (parsed.product !== product) return null;
    if (parsed.role !== "ADMIN") return null;
    if (!Number.isFinite(parsed.exp) || parsed.exp <= now) return null;
    if (parsed.exp > now + EMBED_SSO_TTL_MS + 5_000) return null;
    if (typeof parsed.nonce !== "string" || parsed.nonce.length < 8) return null;
    if (typeof parsed.username !== "string" || !parsed.username.trim()) {
      return null;
    }
    return {
      product: parsed.product,
      exp: parsed.exp,
      nonce: parsed.nonce,
      username: parsed.username.trim().slice(0, 80),
      email:
        typeof parsed.email === "string" && parsed.email.includes("@")
          ? parsed.email.trim().toLowerCase().slice(0, 254)
          : null,
      role: "ADMIN",
    };
  } catch {
    return null;
  }
}

/** Product origin + consume path used by /api/sso/embed. */
export function getProductEmbedConsumeUrl(id: ProductId): string | null {
  const origin = getProductPublicSiteUrl(id);
  if (!origin) return null;
  return `${origin}/api/hub/embed-sso-consume`;
}

/**
 * Products whose attempt detail can be opened via the attempt SSO bridge
 * (/api/sso/attempt). Cambridge keeps its own attempt-token bridge
 * (/api/cambridge-sso); DailyTalk has no attempts and Chinese detail is
 * served by the in-app /p/chinese/[id] page.
 */
export const ATTEMPT_SSO_PRODUCTS = [
  "ielts",
  "exam",
  "toeic",
  "vstep",
] as const;

export type AttemptSsoProduct = (typeof ATTEMPT_SSO_PRODUCTS)[number];

export function isAttemptSsoProduct(
  id: string,
): id is AttemptSsoProduct {
  return (ATTEMPT_SSO_PRODUCTS as readonly string[]).includes(id);
}

/**
 * Canonical result path on the product site for one attempt.
 * The bridge route rebuilds this server-side from validated ids;
 * clients never supply a free-form `next` URL (open-redirect guard).
 * Returns null when a required segment (IELTS slug) is missing.
 */
export function attemptDetailPath(
  product: AttemptSsoProduct,
  attemptId: string,
  slug?: string | null,
): string | null {
  const attempt = attemptId.trim();
  if (!attempt) return null;
  switch (product) {
    case "ielts": {
      const testSlug = slug?.trim();
      if (!testSlug) return null;
      return `/practice/${encodeURIComponent(testSlug)}/${encodeURIComponent(attempt)}/result`;
    }
    case "exam":
      return `/?screen=staff&attempt=${encodeURIComponent(attempt)}`;
    case "toeic":
      return `/manage/toeic/history/${encodeURIComponent(attempt)}`;
    case "vstep":
      return `/manage/vstep/history/${encodeURIComponent(attempt)}`;
    default:
      return null;
  }
}

/**
 * In-app bridge URL for «Xem bài» links. The route mints an embed SSO
 * token and redirects to the product's embed-sso-consume with
 * `next=<detail path>`, so the product sets its native admin cookie
 * and lands on the attempt detail (see docs/SSO.md).
 */
export function attemptBridgeUrl(
  product: AttemptSsoProduct,
  attemptId: string,
  slug?: string | null,
): string | null {
  if (!attemptDetailPath(product, attemptId, slug)) return null;
  const params = new URLSearchParams({
    product,
    attempt: attemptId.trim(),
  });
  if (product === "ielts" && slug?.trim()) {
    params.set("slug", slug.trim());
  }
  return `/api/sso/attempt?${params.toString()}`;
}
