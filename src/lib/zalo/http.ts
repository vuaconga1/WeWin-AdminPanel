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

export function zaloSendErrorStatus(code: string): number {
  if (code === "CONVERSATION_NOT_FOUND" || code === "MESSAGE_NOT_FOUND") {
    return 404;
  }
  if (code === "ZALO_NOT_AUTHORIZED") return 503;
  if (
    code === "EMPTY_TEXT" ||
    code === "TEXT_TOO_LONG" ||
    code === "INVALID_IMAGE_TYPE" ||
    code === "INVALID_FILE_TYPE" ||
    code === "EMPTY_FILE" ||
    code === "IMAGE_TOO_LARGE" ||
    code === "GIF_TOO_LARGE" ||
    code === "FILE_TOO_LARGE" ||
    code === "INVALID_STICKER" ||
    code === "INVALID_REACTION" ||
    code === "INVALID_TEMPLATE" ||
    code === "QUOTE_NOT_FOUND" ||
    code === "CS_WINDOW_CLOSED" ||
    code === "TEMPLATE_REQUIRED" ||
    code === "PHONE_REQUIRED" ||
    code === "TAG_REQUIRED"
  ) {
    return 400;
  }
  return 502;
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
