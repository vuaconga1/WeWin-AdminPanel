import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export type ZaloDeskSessionPayload = {
  imei: string;
  userAgent: string;
  cookies: unknown[];
};

function keyFromSecret(): Buffer {
  const secret = process.env.SESSION_SECRET || "";
  if (secret.length < 16) {
    throw new Error("SESSION_SECRET required to encrypt Zalo Desk sessions");
  }
  return createHash("sha256").update(`wewin-zalo-desk:${secret}`).digest();
}

/** Encrypt UTF-8 plaintext → base64(iv + tag + ciphertext). */
export function encryptDeskSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFromSecret(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptDeskSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  if (buf.length < 28) throw new Error("Invalid encrypted payload");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", keyFromSecret(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function encryptSessionPayload(data: ZaloDeskSessionPayload): string {
  return encryptDeskSecret(JSON.stringify(data));
}

export function decryptSessionPayload(cipher: string): ZaloDeskSessionPayload {
  const parsed = JSON.parse(decryptDeskSecret(cipher)) as ZaloDeskSessionPayload;
  if (
    !parsed ||
    typeof parsed.imei !== "string" ||
    typeof parsed.userAgent !== "string" ||
    !Array.isArray(parsed.cookies)
  ) {
    throw new Error("Invalid session payload shape");
  }
  return parsed;
}
