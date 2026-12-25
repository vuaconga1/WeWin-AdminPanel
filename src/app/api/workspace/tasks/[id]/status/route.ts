import { after, NextResponse } from "next/server";
import { flushAssignmentMail } from "@/lib/workspace/assignment-mail";
import { requirePanelApi } from "@/lib/api-auth";
import {
  firstZodMessage,
  updateTaskStatusSchema,
} from "@/lib/workspace/schemas";
import {
  updateWorkspaceTaskStatus,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

type Props = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Props) {
  const auth = await requirePanelApi({ page: "workspace" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const { id } = await params;
  if (!id || id.length > 64) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = updateTaskStatusSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const board = await updateWorkspaceTaskStatus(
      auth.user,
      id,
      parsed.data.status,
      parsed.data.updated,
      { action: parsed.data.action, note: parsed.data.note },
    );
    after(flushAssignmentMail);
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
    console.error("[workspace/tasks/status]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không cập nhật được trạng thái." },
      { status: 500, headers: NO_STORE },
    );
  }
}
