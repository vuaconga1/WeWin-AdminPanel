import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export function messengerVerifyToken() {
  return process.env.META_VERIFY_TOKEN?.trim() || "";
}

export function verifyMessengerSignature(rawBody: string, header: string | null) {
  const secret = process.env.META_APP_SECRET?.trim() || "";
  if (!secret) return process.env.NODE_ENV !== "production";
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const actual = header.slice("sha256=".length);
  try {
    const a = Buffer.from(actual, "hex");
    const b = Buffer.from(expected, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
