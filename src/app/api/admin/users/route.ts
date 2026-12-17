import { NextResponse } from "next/server";
import { requireAdminApi, requirePanelApi } from "@/lib/api-auth";
import {
  createAdminUserSchema,
  firstZodCode,
  listAdminUsersQuerySchema,
  messageForCode,
} from "@/lib/admin-users/schemas";
import {
  AdminUsersError,
  createAdminUser,
  listAdminUsers,
} from "@/lib/admin-users/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requirePanelApi({ page: "accounts" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const parsed = listAdminUsersQuerySchema.safeParse(
    Object.fromEntries(url.searchParams.entries()),
  );
  if (!parsed.success) {
    const code = firstZodCode(parsed.error);
    return NextResponse.json(
      { code, message: messageForCode(code) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await listAdminUsers(parsed.data);
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    console.error("[admin/users GET]", err);
    return NextResponse.json(
      {
        code: "SERVER_ERROR",
        message: "Không tải được danh sách tài khoản.",
      },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminApi("accounts", "create");
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = createAdminUserSchema.safeParse(raw);
  if (!parsed.success) {
    const code = firstZodCode(parsed.error);
    return NextResponse.json(
      { code, message: messageForCode(code) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const user = await createAdminUser(parsed.data);
    return NextResponse.json({ user }, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status =
        err.code === "EMAIL_TAKEN" ||
        err.code === "USERNAME_TAKEN" ||
        err.code === "CONFLICT"
          ? 409
          : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[admin/users POST]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không tạo được tài khoản." },
      { status: 500, headers: NO_STORE },
    );
  }
}
