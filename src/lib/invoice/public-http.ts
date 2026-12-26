import "server-only";
import { NextResponse } from "next/server";

export const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_BODY_BYTES = 16_384;

export function jsonPublic(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

/** Cross-site POSTs are rejected. Missing Origin is allowed (same as the DailyTalk form). */
export function rejectCrossOrigin(request: Request): NextResponse | null {
  if (request.method === "GET") return null;
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return jsonPublic({ error: "Origin không hợp lệ." }, 403);
  }
  if (!host || originHost !== host) return jsonPublic({ error: "Origin không hợp lệ." }, 403);
  return null;
}

export async function readPublicJson(request: Request): Promise<Record<string, unknown> | NextResponse> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return jsonPublic({ error: "Nội dung quá lớn." }, 413);
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return jsonPublic({ error: "JSON không hợp lệ." }, 400);
  }
  if (raw.length > MAX_BODY_BYTES) return jsonPublic({ error: "Nội dung quá lớn." }, 413);
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return jsonPublic({ error: "JSON không hợp lệ." }, 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonPublic({ error: "JSON phải là object." }, 400);
  }
  return body as Record<string, unknown>;
}
