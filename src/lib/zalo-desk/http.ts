import { canSee, canWrite, type WriteAction } from "@/lib/page-access";
import { NextResponse } from "next/server";
import type { SessionUser } from "@/lib/session";
import { requirePanelApi } from "@/lib/api-auth";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function jsonError(code: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ code, ...extra }, { status, headers: NO_STORE });
}

export async function requireZaloDeskApi(action?: WriteAction): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }
> {
  const auth = await requirePanelApi({ page: "zalo" });
  if (!auth.ok) {
    return { ok: false, response: jsonError(auth.code, auth.status) };
  }
  return scopeDeskAccess(auth.user, action);
}

// Scope the existing account and owner checks to campuses that allow this action.
export function scopeDeskAccess(viewer: SessionUser, action?: WriteAction) {
  const user = action
    ? { ...viewer, pages: viewer.pages?.filter(page => canWrite(viewer, page, action)) }
    : viewer;
  if (!(canSee(user, "zalo.xvnt") || canSee(user, "zalo.ntl") || canSee(user, "zalo.personal"))) {
    return { ok: false as const, response: jsonError("ZALO_DESK_FORBIDDEN", 403) };
  }
  return { ok: true as const, user };
}
