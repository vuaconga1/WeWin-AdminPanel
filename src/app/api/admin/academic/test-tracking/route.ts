import { canSee } from "@/lib/page-access";
import { jsonResponse } from "@/lib/server-timing";
import { getSessionUser } from "@/lib/session";
import { loadAcademicTestTracking } from "@/server/academic/test-tracking";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const started = performance.now();
  const reply = (status: number, body: object) =>
    jsonResponse(body, started, {
      status,
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });

  const user = await getSessionUser();
  if (!user) return reply(401, { error: "LOGIN_REQUIRED" });
  if (!canSee(user, "academic")) return reply(403, { error: "FORBIDDEN_ROLE" });

  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  try {
    const data = await loadAcademicTestTracking(fresh);
    return reply(200, data);
  } catch (err) {
    const code = err instanceof Error ? err.message : "TRACKING_UNAVAILABLE";
    console.error("[academic/test-tracking] fetch failed:", code);
    return reply(503, {
      error: "TRACKING_UNAVAILABLE",
      message:
        code === "SHEET_NOT_ACCESSIBLE"
          ? "Không đọc được file Tracking Test. Kiểm tra quyền chia sẻ link xem trên Google Sheets."
          : "Tạm thời không tải được bảng Tracking Test từ Google Sheets. Hãy bấm Làm mới để thử lại.",
    });
  }
}
