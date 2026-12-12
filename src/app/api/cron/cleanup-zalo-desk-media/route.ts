import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { purgeExpiredDeskMediaUrls } from "@/lib/zalo-desk/media-cleanup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  try {
    const a = Buffer.from(header);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Daily: clear mediaUrl on Desk messages older than retention (default 60d / ~2 months).
 * Message text / rows are kept permanently.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json(
      { code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE },
    );
  }

  try {
    const result = await purgeExpiredDeskMediaUrls();
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (err) {
    console.error("[cron/cleanup-zalo-desk-media]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Cleanup failed." },
      { status: 500, headers: NO_STORE },
    );
  }
}
