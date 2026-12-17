import { canSee, productKey } from "@/lib/page-access";
import { NextResponse } from "next/server";
import { aggregateDashboard } from "@/lib/aggregate-dashboard";
import { requirePanelApi } from "@/lib/api-auth";
import { jsonResponse } from "@/lib/server-timing";
import { SessionError } from "@/lib/session";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const started = performance.now();
  try {
    // Teaching roles get the aggregate-only overview (counts, no PII).
    const auth = await requirePanelApi({ allowTeaching: true, page: "home.placement" });
    if (!auth.ok) {
      return NextResponse.json(
        { code: auth.code },
        { status: auth.status, headers: NO_STORE },
      );
    }

    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    const result = await aggregateDashboard({ fresh });
    const recent = result.recent.filter(row =>
      canSee(auth.user, row.product === "dailytalk" ? "dailytalk.activity" : productKey(row.product)));
    return jsonResponse({ ...result, recent }, started, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof SessionError) {
      return NextResponse.json(
        { code: error.code },
        {
          status: error.code === "LOGIN_REQUIRED" ? 401 : 403,
          headers: NO_STORE,
        },
      );
    }
    console.error("[api/dashboard]", error);
    return NextResponse.json(
      { code: "SERVER_ERROR" },
      { status: 500, headers: NO_STORE },
    );
  }
}
