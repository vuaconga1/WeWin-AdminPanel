import { requirePanelApi } from "@/lib/api-auth";
import { jsonResponse } from "@/lib/server-timing";
import {
  listMyOpenAssignedTasks,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const started = performance.now();
  const auth = await requirePanelApi({ page: "workspace.my-tasks" });
  if (!auth.ok) {
    return jsonResponse(
      { code: auth.code },
      started,
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    const payload = await listMyOpenAssignedTasks(auth.user);
    return jsonResponse(payload, started, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return jsonResponse(
        { code: err.code, message: err.message },
        started,
        {
          status: 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/my-tasks GET]", err);
    return jsonResponse(
      { code: "SERVER_ERROR", message: "Không tải được công việc của bạn." },
      started,
      { status: 500, headers: NO_STORE },
    );
  }
}
