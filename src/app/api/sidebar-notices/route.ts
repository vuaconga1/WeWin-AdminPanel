import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import { getSidebarNotices } from "@/lib/sidebar-notices";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    const payload = await getSidebarNotices(auth.user);
    return NextResponse.json(payload, { headers: NO_STORE });
  } catch (err) {
    console.error("[sidebar-notices GET]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR" },
      { status: 500, headers: NO_STORE },
    );
  }
}
