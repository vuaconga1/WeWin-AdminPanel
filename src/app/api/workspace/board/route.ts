import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  getWorkspaceBoard,
  WorkspaceError,
} from "@/lib/workspace/service";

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
    const board = await getWorkspaceBoard(auth.user);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status: err.code === "STAFF_REQUIRED" || err.code === "EMAIL_REQUIRED" ? 403 : 400, headers: NO_STORE },
      );
    }
    console.error("[workspace/board]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không tải được Workspace." },
      { status: 500, headers: NO_STORE },
    );
  }
}
