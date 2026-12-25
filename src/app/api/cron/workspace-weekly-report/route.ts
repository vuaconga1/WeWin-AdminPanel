import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dispatchWorkspaceWeeklyReport } from "@/lib/workspace/weekly-report";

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
 * Weekly Workspace task report email (Mondays ~08:30 Asia/Ho_Chi_Minh).
 * Idempotent per week via WorkspaceWeeklyDispatch unless ?force=1 is passed.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json(
      { code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE },
    );
  }

  const force = new URL(request.url).searchParams.get("force") === "1";
  try {
    const result = await dispatchWorkspaceWeeklyReport({ force });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    console.error("[cron/workspace-weekly-report]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Weekly report failed." },
      { status: 500, headers: NO_STORE },
    );
  }
}
