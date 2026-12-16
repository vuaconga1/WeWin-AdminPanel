import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  changeOwnPasswordSchema,
  firstZodCode,
  messageForCode,
} from "@/lib/admin-users/schemas";
import {
  AdminUsersError,
  changeOwnPassword,
} from "@/lib/admin-users/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const raw = await request.json().catch(() => null);
  const parsed = changeOwnPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    const code = firstZodCode(parsed.error);
    return NextResponse.json(
      { code, message: messageForCode(code) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await changeOwnPassword(
      auth.user,
      parsed.data.currentPassword,
      parsed.data.newPassword,
    );
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status = err.code === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[account/password POST]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không đổi được mật khẩu." },
      { status: 500, headers: NO_STORE },
    );
  }
}
