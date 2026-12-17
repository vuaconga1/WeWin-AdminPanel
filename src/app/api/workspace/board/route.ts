import { requirePanelApi } from "@/lib/api-auth";
import { jsonResponse } from "@/lib/server-timing";
import {
  getWorkspaceBoard,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const started = performance.now();
  const auth = await requirePanelApi({ page: "workspace" });
  if (!auth.ok) {
    return jsonResponse(
      { code: auth.code },
      started,
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    const board = await getWorkspaceBoard(auth.user);
    return jsonResponse(board, started, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return jsonResponse(
        { code: err.code, message: err.message },
        started,
        {
          status:
            err.code === "STAFF_REQUIRED" || err.code === "EMAIL_REQUIRED"
              ? 403
              : 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/board]", err);
    return jsonResponse(
      { code: "SERVER_ERROR", message: "Không tải được Workspace." },
      started,
      { status: 500, headers: NO_STORE },
    );
  }
}
