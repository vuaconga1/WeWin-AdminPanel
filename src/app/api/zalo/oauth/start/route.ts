import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/api-auth";
import { getZaloServerConfig } from "@/lib/zalo/config";
import { beginOAuth } from "@/lib/zalo/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Start Zalo OA OAuth (PKCE). Redirects the browser to Zalo permission page.
 * ADMIN only — OA admin clicks Allow → Zalo hits /api/zalo/oauth/callback.
 */
export async function GET(request: Request) {
  const auth = await requireAdminApi("zalo.oa", "update");
  if (!auth.ok) {
    if (auth.status === 401) {
      const login = new URL("/login", request.url);
      login.searchParams.set("next", "/api/zalo/oauth/start");
      return NextResponse.redirect(login, { headers: NO_STORE });
    }
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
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
        {
          ok: true,
          url,
          callback: `${process.env.NEXT_PUBLIC_ADMIN_ORIGIN || "https://admin.wewin.edu.vn"}/api/zalo/oauth/callback`,
        },
        { headers: NO_STORE },
      );
    }
    if (format === "link") {
      const safe = url
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;");
      return new NextResponse(
        `<!doctype html><html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Link cấp quyền Zalo OA</title>
<style>body{font:15px/1.5 Be Vietnam Pro,Segoe UI,sans-serif;background:#f3f5f8;margin:0}main{max-width:560px;margin:40px auto;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:16px}a.btn{display:inline-flex;margin-top:12px;padding:12px 18px;border-radius:10px;background:#0d1b3e;color:#fff;text-decoration:none;font-weight:700}code{word-break:break-all;font-size:12px}</style></head>
<body><main><h1>Gửi link này cho admin OA</h1>
<p>Admin Official Account mở link, đăng nhập Zalo và bấm <b>Cho phép</b>.</p>
<p><a class="btn" href="${safe}">Mở trang cấp quyền Zalo</a></p>
<p><code>${safe}</code></p>
<p>Link có hiệu lực ngắn (~10 phút) vì kèm PKCE state.</p>
</main></body></html>`,
        {
          status: 200,
          headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" },
        },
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
