import { canSee } from "@/lib/page-access";
import { NextResponse } from "next/server";
import type { SessionUser } from "@/lib/session";
import { requirePanelApi } from "@/lib/api-auth";
import { canAccessZaloDesk } from "@/lib/zalo-desk/access";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function jsonError(code: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ code, ...extra }, { status, headers: NO_STORE });
}

export async function requireZaloDeskApi(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }
> {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    return { ok: false, response: jsonError(auth.code, auth.status) };
  }
  if (!canAccessZaloDesk(auth.user.role) || !(canSee(auth.user, "zalo.xvnt") || canSee(auth.user, "zalo.ntl"))) {
    return { ok: false, response: jsonError("ZALO_DESK_FORBIDDEN", 403) };
  }
  return { ok: true, user: auth.user };
}
