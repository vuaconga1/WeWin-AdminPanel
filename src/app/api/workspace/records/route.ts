import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  firstZodMessage,
  saveRecordBodySchema,
} from "@/lib/workspace/schemas";
import {
  saveWorkspaceRecord,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requirePanelApi();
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

  try {
    const board = await saveWorkspaceRecord(
      auth.user,
      parsed.data.kind,
      parsed.data.record,
    );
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
