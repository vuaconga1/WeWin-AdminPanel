import { requirePanelApi } from "@/lib/api-auth";
import { jsonResponse } from "@/lib/server-timing";
import { getSidebarNotices } from "@/lib/sidebar-notices";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const started = performance.now();
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return jsonResponse(
      { code: auth.code },
      started,
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    const payload = await getSidebarNotices(auth.user);
    return jsonResponse(payload, started, { headers: NO_STORE });
  } catch (err) {
    console.error("[sidebar-notices GET]", err);
    return jsonResponse(
      { code: "SERVER_ERROR" },
      started,
      { status: 500, headers: NO_STORE },
    );
  }
}
