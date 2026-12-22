import { NextResponse } from "next/server";
import { completeOAuth, zaloOAuthCallbackUrl } from "@/lib/zalo/oauth";
import { scheduleOaHistorySync } from "@/lib/zalo/history-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function esc(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlPage(title: string, body: string, ok: boolean) {
  const color = ok ? "#047857" : "#b45309";
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(title)}</title>
<style>
body{margin:0;font:15px/1.5 Be Vietnam Pro,Segoe UI,sans-serif;background:#f3f5f8;color:#18243b}
main{max-width:520px;margin:48px auto;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:16px;box-shadow:0 8px 24px #0d1b3e0f}
h1{margin:0 0 8px;font-size:22px;color:${color}}
p{margin:0 0 12px;color:#536176}
a{display:inline-flex;margin-top:8px;padding:10px 16px;border-radius:10px;background:#0d1b3e;color:#fff;text-decoration:none;font-weight:600}
code{font-size:12px;background:#f5f7fa;padding:2px 6px;border-radius:6px}
</style>
</head>
<body><main>
<h1>${esc(title)}</h1>
${body}
<p><a href="/zalo">Mở Zalo OA trong Admin Panel</a></p>
</main></body></html>`;
}

/**
 * Public callback — Zalo redirects OA admin here with ?code=&state=&oa_id=
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oaId = url.searchParams.get("oa_id");
  const error = url.searchParams.get("error");

  if (error) {
    return new NextResponse(
      htmlPage(
        "Ủy quyền bị từ chối",
        `<p>Zalo trả lỗi: <code>${esc(error)}</code></p><p>Callback: <code>${esc(zaloOAuthCallbackUrl())}</code></p>`,
        false,
      ),
      { status: 400, headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" } },
    );
  }

  if (!code || !state) {
    return new NextResponse(
      htmlPage(
        "Callback Zalo sẵn sàng",
        `<p>Route <code>/api/zalo/oauth/callback</code> đang hoạt động. Zalo sẽ redirect về đây sau khi OA admin cấp quyền.</p>
         <p>Thiếu <code>code</code> hoặc <code>state</code> trên request này.</p>
         <p>Callback URL: <code>${esc(zaloOAuthCallbackUrl())}</code></p>`,
        true,
      ),
      { status: 200, headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" } },
    );
  }

  try {
    const result = await completeOAuth({
      code,
      state,
      oaIdFromQuery: oaId,
    });
    scheduleOaHistorySync("oauth");
    return new NextResponse(
      htmlPage(
        "Ủy quyền Zalo OA thành công",
        `<p>Đã lưu access token cho OA <code>${esc(result.oaId)}</code> (dùng chung NTL + XVNT).</p>
         <p>Webhook: <code>/api/webhooks/zalo</code></p>`,
        true,
      ),
      { status: 200, headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "UNKNOWN";
    return new NextResponse(
      htmlPage(
        "Không đổi được token",
        `<p>Lỗi: <code>${esc(message)}</code></p><p>Thử lại từ trang Zalo OA → Kết nối.</p>`,
        false,
      ),
      { status: 400, headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}
