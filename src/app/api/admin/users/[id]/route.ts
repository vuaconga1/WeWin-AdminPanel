import { disconnectPanelSockets } from "@/lib/disconnect-panel-sockets";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/api-auth";
import {
  firstZodCode,
  messageForCode,
  updateAdminUserSchema,
} from "@/lib/admin-users/schemas";
import {
  AdminUsersError,
  deleteAdminUser,
  updateAdminUser,
} from "@/lib/admin-users/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

const idSchema = z.string().trim().min(1).max(64);

type RouteCtx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: RouteCtx) {
  const auth = await requireAdminApi("accounts", "update");
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = idSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = updateAdminUserSchema.safeParse(raw);
  if (!parsed.success) {
    const code = firstZodCode(parsed.error);
    return NextResponse.json(
      { code, message: messageForCode(code) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const user = await updateAdminUser(auth.user, idParsed.data, parsed.data);
    if (parsed.data.campus !== undefined || parsed.data.role) disconnectPanelSockets(idParsed.data);
    return NextResponse.json({ user }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status =
        err.code === "NOT_FOUND"
          ? 404
          : err.code === "EMAIL_TAKEN" ||
              err.code === "USERNAME_TAKEN" ||
              err.code === "CONFLICT"
            ? 409
            : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[admin/users PATCH]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không cập nhật được tài khoản." },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(_request: Request, ctx: RouteCtx) {
  const auth = await requireAdminApi("accounts", "delete");
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = idSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await deleteAdminUser(auth.user, idParsed.data);
    disconnectPanelSockets(idParsed.data);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status = err.code === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[admin/users DELETE]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không xoá được tài khoản." },
      { status: 500, headers: NO_STORE },
    );
  }
}
