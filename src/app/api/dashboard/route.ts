import { NextResponse } from "next/server";
import { aggregateDashboard } from "@/lib/aggregate-dashboard";
import { requirePanelApi } from "@/lib/api-auth";
import { SessionError } from "@/lib/session";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, max-age=45" };

export async function GET() {
  try {
    const auth = await requirePanelApi();
    if (!auth.ok) {
      return NextResponse.json(
        { code: auth.code },
        { status: auth.status, headers: NO_STORE },
      );
    }

    const result = await aggregateDashboard();
    return NextResponse.json(result, { headers: NO_STORE });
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
