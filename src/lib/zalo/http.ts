import "server-only";

import { NextResponse } from "next/server";
import type { SessionUser } from "@/lib/session";
import { requirePanelApi } from "@/lib/api-auth";
import { canAccessZalo } from "@/lib/zalo-desk/access-client";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function jsonError(
  code: string,
  status: number,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json({ code, ...extra }, { status, headers: NO_STORE });
}

/** Zalo OA REST — ADMIN and OFFICE only. */
export async function requireZaloApi(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }
> {
  const auth = await requirePanelApi({ page: "zalo.oa" });
  if (!auth.ok) {
    return { ok: false, response: jsonError(auth.code, auth.status) };
  }
  if (!canAccessZalo(auth.user.role)) {
    return { ok: false, response: jsonError("ZALO_FORBIDDEN", 403) };
  }
  return { ok: true, user: auth.user };
}
