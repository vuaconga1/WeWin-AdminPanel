import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  firstZodMessage,
  workspaceDescriptionQuerySchema,
} from "@/lib/workspace/schemas";
import {
  getWorkspaceDescription,
  WorkspaceError,
} from "@/lib/workspace/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requirePanelApi({ page: "workspace" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const parsed = workspaceDescriptionQuerySchema.safeParse({
    kind: url.searchParams.get("kind") ?? "",
    id: url.searchParams.get("id") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: firstZodMessage(parsed.error) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const body = await getWorkspaceDescription(
      auth.user,
      parsed.data.kind,
      parsed.data.id,
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof WorkspaceError) {
      const status =
        err.code === "FORBIDDEN"
          ? 403
          : err.code === "NOT_FOUND"
            ? 404
            : err.code === "EMAIL_REQUIRED" || err.code === "STAFF_REQUIRED"
              ? 403
              : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[workspace/descriptions]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không tải được mô tả." },
      { status: 500, headers: NO_STORE },
    );
  }
}
