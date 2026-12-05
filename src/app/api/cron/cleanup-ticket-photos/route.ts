import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  purgeTicketPhotosBefore,
  vnDayOfMonth,
  vnMonthStart,
} from "@/lib/tickets/service";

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
 * Monthly ticket screenshot cleanup.
 * Vercel Cron hits this daily; we only purge on day 1 (Asia/Ho_Chi_Minh).
 * Deletes previous-month files in the Drive folder + DB attachment rows.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json(
      { code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE },
    );
  }

  const force = new URL(request.url).searchParams.get("force") === "1";
  const day = vnDayOfMonth();
  if (!force && day !== 1) {
    return NextResponse.json(
      { ok: true, skipped: true, reason: "NOT_FIRST_OF_MONTH", day },
      { headers: NO_STORE },
    );
  }

  try {
    const result = await purgeTicketPhotosBefore(vnMonthStart());
    return NextResponse.json({ ok: true, skipped: false, ...result }, {
      headers: NO_STORE,
    });
  } catch (err) {
    console.error("[cron/cleanup-ticket-photos]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Cleanup failed." },
      { status: 500, headers: NO_STORE },
    );
  }
}
