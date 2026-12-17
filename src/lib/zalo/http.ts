import "server-only";

import { NextResponse } from "next/server";
import type { SessionUser } from "@/lib/session";
import type { WriteAction } from "@/lib/page-access";
import { requirePanelApi } from "@/lib/api-auth";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function jsonError(
  code: string,
  status: number,
  extra?: Record<string, unknown>,
) {
  return NextResponse.json({ code, ...extra }, { status, headers: NO_STORE });
}

/** Zalo OA REST requires an enabled OA page permission. */
export async function requireZaloApi(action?: WriteAction): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse }
> {
  const auth = await requirePanelApi({ page: "zalo.oa", action });
  if (!auth.ok) {
    return { ok: false, response: jsonError(auth.code, auth.status) };
  }
  return { ok: true, user: auth.user };
}
