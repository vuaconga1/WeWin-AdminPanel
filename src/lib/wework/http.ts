import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import type { WriteAction } from "@/lib/page-access";
import { firstZodMessage, WeworkError, weworkStatus } from "@/lib/wework/error-map";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export async function weworkAuth(page: string, action?: WriteAction) {
  const auth = await requirePanelApi(action ? { page, action } : { page });
  if (!auth.ok) {
    return {
      user: null,
      error: NextResponse.json({ code: auth.code }, { status: auth.status, headers: NO_STORE }),
    };
  }
  return { user: auth.user, error: null };
}

export function weworkFail(err: unknown, fallback: string) {
  if (err instanceof WeworkError) {
    return NextResponse.json(
      { code: err.code, message: err.message },
      { status: weworkStatus(err.code), headers: NO_STORE },
    );
  }
  console.error("[wework]", err);
  return NextResponse.json(
    { code: "SERVER_ERROR", message: fallback },
    { status: 500, headers: NO_STORE },
  );
}

export function invalidJson() {
  return NextResponse.json(
    { code: "INVALID_INPUT", message: "Dữ liệu gửi lên không hợp lệ." },
    { status: 400, headers: NO_STORE },
  );
}

export function invalidZod(error: { issues: { message?: string }[] } | Parameters<typeof firstZodMessage>[0]) {
  return NextResponse.json(
    { code: "INVALID_INPUT", message: firstZodMessage(error as Parameters<typeof firstZodMessage>[0]) },
    { status: 400, headers: NO_STORE },
  );
}
