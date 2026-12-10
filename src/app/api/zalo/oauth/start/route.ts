import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import { getZaloServerConfig } from "@/lib/zalo/config";
import { beginOAuth } from "@/lib/zalo/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Start Zalo OA OAuth (PKCE). Redirects the browser to Zalo permission page.
 * Admin OA clicks Allow → Zalo hits /api/zalo/oauth/callback.
 */
export async function GET(request: Request) {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", "/api/zalo/oauth/start");
    return NextResponse.redirect(login, { headers: NO_STORE });
  }

  const cfg = getZaloServerConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      { code: "ZALO_NOT_CONFIGURED", message: "Missing ZALO_APP_ID/SECRET/OA_ID" },
      { status: 503, headers: NO_STORE },
    );
  }

  try {
    const { url } = await beginOAuth(auth.user.id);
    const format = new URL(request.url).searchParams.get("format");
    if (format === "json") {
      return NextResponse.json(
        { ok: true, url, callback: `${process.env.NEXT_PUBLIC_ADMIN_ORIGIN || "https://admin.wewin.edu.vn"}/api/zalo/oauth/callback` },
        { headers: NO_STORE },
      );
    }
    return NextResponse.redirect(url, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : "ZALO_OAUTH_START_FAILED";
    return NextResponse.json(
      { code: "ZALO_OAUTH_START_FAILED", message },
      { status: 500, headers: NO_STORE },
    );
  }
}
