import "server-only";
import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import type { WriteAction } from "@/lib/page-access";

export const NO_STORE = { "Cache-Control": "private, no-store" };

export function jsonError(code: string, status: number) {
  return NextResponse.json({ code }, { status, headers: NO_STORE });
}

export async function requireMessengerApi(action?: WriteAction) {
  const auth = await requirePanelApi({ page: "zalo.messenger", action });
  if (!auth.ok) {
    return { ok: false as const, response: jsonError(auth.code, auth.status) };
  }
  return { ok: true as const, user: auth.user };
}
