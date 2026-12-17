import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  firstZodMessage,
  updateMyHrProfileSchema,
} from "@/lib/workspace/schemas";
import {
  updateMyHrProfile,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function PATCH(request: Request) {
  const auth = await requirePanelApi({ page: "workspace.teams", action: "update" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = updateMyHrProfileSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const board = await updateMyHrProfile(auth.user, parsed.data);
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        {
          status: err.code === "FORBIDDEN" ? 403 : 400,
          headers: NO_STORE,
        },
      );
    }
    console.error("[workspace/staff/me]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không cập nhật được hồ sơ." },
      { status: 500, headers: NO_STORE },
    );
  }
}
