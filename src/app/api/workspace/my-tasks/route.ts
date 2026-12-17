import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  listMyOpenAssignedTasks,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const auth = await requirePanelApi({ page: "workspace.my-tasks" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    const payload = await listMyOpenAssignedTasks(auth.user);
    return NextResponse.json(payload, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        {
          status: err.code === "EMAIL_REQUIRED" ? 400 : 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/my-tasks GET]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không tải được công việc của bạn." },
      { status: 500, headers: NO_STORE },
    );
  }
}
