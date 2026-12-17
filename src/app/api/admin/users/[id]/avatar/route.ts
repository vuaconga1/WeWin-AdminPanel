import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi, requirePanelApi } from "@/lib/api-auth";
import { messageForCode } from "@/lib/admin-users/schemas";
import {
  AdminUsersError,
  clearUserAvatar,
  getUserAvatar,
  getUserAvatarMeta,
  setUserAvatar,
} from "@/lib/admin-users/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const idSchema = z.string().trim().min(1).max(64);

type RouteCtx = { params: Promise<{ id: string }> };

function avatarHeaders(meta: { mimeType: string; updatedAt: string }) {
  return {
    ...NO_STORE,
    "Content-Type": meta.mimeType,
    "X-Avatar-Updated": meta.updatedAt,
  };
}

async function parseId(ctx: RouteCtx) {
  return idSchema.safeParse((await ctx.params).id);
}

export async function HEAD(_request: Request, ctx: RouteCtx) {
  const auth = await requirePanelApi({ page: "accounts" });
  if (!auth.ok) {
    return new NextResponse(null, {
      status: auth.status,
      headers: NO_STORE,
    });
  }

  const idParsed = await parseId(ctx);
  if (!idParsed.success) {
    return new NextResponse(null, { status: 400, headers: NO_STORE });
  }

  const meta = await getUserAvatarMeta(idParsed.data);
  if (!meta) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }
  return new NextResponse(null, {
    status: 200,
    headers: avatarHeaders(meta),
  });
}

export async function GET(_request: Request, ctx: RouteCtx) {
  const auth = await requirePanelApi({ page: "accounts" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = await parseId(ctx);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  const avatar = await getUserAvatar(idParsed.data);
  if (!avatar) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }

  return new NextResponse(new Uint8Array(avatar.data), {
    status: 200,
    headers: avatarHeaders(avatar),
  });
}

export async function POST(request: Request, ctx: RouteCtx) {
  const auth = await requireAdminApi("accounts", "update");
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = await parseId(ctx);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      {
        code: "INVALID_INPUT",
        message: messageForCode("INVALID_INPUT"),
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const file = form.get("avatar");
  if (!(file instanceof File)) {
    return NextResponse.json(
      {
        code: "AVATAR_REQUIRED",
        message: messageForCode("AVATAR_REQUIRED"),
      },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const meta = await setUserAvatar(auth.user, idParsed.data, file);
    return NextResponse.json(
      { ok: true, avatarUpdatedAt: meta.updatedAt },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status =
        err.code === "NOT_FOUND"
          ? 404
          : err.code === "AVATAR_TOO_LARGE"
            ? 413
            : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[admin/users/avatar POST]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không cập nhật được ảnh đại diện." },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(_request: Request, ctx: RouteCtx) {
  const auth = await requireAdminApi("accounts", "update");
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = await parseId(ctx);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT", message: "ID không hợp lệ." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await clearUserAvatar(auth.user, idParsed.data);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status = err.code === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[admin/users/avatar DELETE]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không xoá được ảnh đại diện." },
      { status: 500, headers: NO_STORE },
    );
  }
}
