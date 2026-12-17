import { canWrite } from "@/lib/page-access";
import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  deleteStaffSchema,
  firstZodMessage,
  saveStaffSchema,
} from "@/lib/workspace/schemas";
import {
  deleteHrStaff,
  saveHrStaff,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requirePanelApi({ page: "workspace.teams" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = saveStaffSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  if (!canWrite(auth.user, "workspace.teams", parsed.data.id ? "update" : "create")) {
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 403, headers: NO_STORE });
  }

  try {
    const board = await saveHrStaff(auth.user, parsed.data);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        {
          status:
            err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/staff]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không lưu được nhân sự." },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await requirePanelApi({ page: "workspace.teams", action: "delete" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = deleteStaffSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const board = await deleteHrStaff(auth.user, parsed.data);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        {
          status:
            err.code === "FORBIDDEN"
              ? 403
              : err.code === "NOT_FOUND"
                ? 404
                : 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/staff DELETE]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không xoá được nhân sự." },
      { status: 500, headers: NO_STORE },
    );
  }
}
