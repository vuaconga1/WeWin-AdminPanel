import { canSee } from "@/lib/page-access";
import { flushAssignmentMail } from "@/lib/workspace/assignment-mail";
import { after, NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  deleteTeamSchema,
  firstZodMessage,
  saveRecordBodySchema,
} from "@/lib/workspace/schemas";
import {
  deleteWorkspaceTeam,
  saveWorkspaceRecord,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requirePanelApi({ page: "workspace" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = saveRecordBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  if (parsed.data.kind === "teams" && !canSee(auth.user, "workspace.teams")) {
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 403, headers: NO_STORE });
  }
  try {
    const board = await saveWorkspaceRecord(
      auth.user,
      parsed.data.kind,
      parsed.data.record,
    );
    if (parsed.data.kind === "tasks") after(flushAssignmentMail);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      const status =
        err.code === "FORBIDDEN"
          ? 403
          : err.code === "NOT_FOUND"
            ? 404
            : err.code === "STALE_VERSION"
              ? 409
              : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[workspace/records]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không lưu được bản ghi." },
      { status: 500, headers: NO_STORE },
    );
  }
}

/** Delete a workspace team (admin only; team must have no projects/tasks). */
export async function DELETE(request: Request) {
  const auth = await requirePanelApi({ page: "workspace.teams" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = deleteTeamSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const board = await deleteWorkspaceTeam(auth.user, parsed.data);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      const status =
        err.code === "FORBIDDEN"
          ? 403
          : err.code === "NOT_FOUND"
            ? 404
            : err.code === "TEAM_NOT_EMPTY"
              ? 409
              : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[workspace/records DELETE]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không xoá được team." },
      { status: 500, headers: NO_STORE },
    );
  }
}
