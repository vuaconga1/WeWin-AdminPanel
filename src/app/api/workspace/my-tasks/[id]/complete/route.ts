import { after, NextResponse } from "next/server";
import { flushAssignmentMail } from "@/lib/workspace/assignment-mail";
import { z } from "zod";
import { requirePanelApi } from "@/lib/api-auth";
import {
  completeMyAssignedTask,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

const bodySchema = z.object({
  updated: z.string().trim().min(1).max(64),
  note: z.string().trim().max(2000).optional().default(""),
});

type Props = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Props) {
  const auth = await requirePanelApi({ page: "workspace.my-tasks", action: "update" });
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
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "Thiếu phiên bản công việc." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const payload = await completeMyAssignedTask(
      auth.user,
      id,
      parsed.data.updated,
      parsed.data.note,
    );
    after(flushAssignmentMail);
    return NextResponse.json(payload, { headers: NO_STORE });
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
    console.error("[workspace/my-tasks/complete]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không hoàn thành được công việc." },
      { status: 500, headers: NO_STORE },
    );
  }
}
