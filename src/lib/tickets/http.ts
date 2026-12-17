import "server-only";
import { canSee, canWrite, type WriteAction } from "@/lib/page-access";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { requireAdminApi, requirePanelApi } from "@/lib/api-auth";
import { fieldErrors } from "@/lib/tickets/schemas";
import { TicketError } from "@/lib/tickets/service";
import { ticketErrorMessage } from "@/lib/tickets/constants";

export const NO_STORE = { "Cache-Control": "private, no-store" };

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

export function errorJson(
  code: string,
  status: number,
  fields?: Record<string, string>,
) {
  return NextResponse.json(
    { code, message: ticketErrorMessage(code), ...(fields ? { fields } : {}) },
    { status, headers: NO_STORE },
  );
}

export function invalidInput(error: z.ZodError) {
  return errorJson("INVALID_INPUT", 400, fieldErrors(error));
}

type TicketScope = "bugs" | "features" | "archive" | "export";

async function ticketAuth(scope: TicketScope, admin: boolean, action?: WriteAction) {
  const auth = admin ? await requireAdminApi("tickets") : await requirePanelApi({ allowTeaching: true, page: "tickets" });
  if (!auth.ok) return { user: null, error: errorJson(auth.code, auth.status) };
  const allowed = scope === "export"
    ? canSee(auth.user, "tickets.bugs") || canSee(auth.user, "tickets.features")
    : canSee(auth.user, "tickets." + scope);
  if (!allowed || (action && !canWrite(auth.user, "tickets." + scope, action))) return { user: null, error: errorJson("FORBIDDEN_ROLE", 403) };
  return { user: auth.user, error: null };
}

export const authPanel = (scope: TicketScope, action?: WriteAction) => ticketAuth(scope, false, action);
export const authAdmin = (scope: TicketScope, action: WriteAction) => ticketAuth(scope, true, action);

/** Map thrown errors to a safe JSON response (never leak stack traces). */
export function handleError(scope: string, err: unknown) {
  if (err instanceof TicketError) {
    const status =
      err.code === "NOT_FOUND"
        ? 404
        : err.code === "PHOTO_TOO_LARGE"
          ? 413
          : 400;
    const fields = err.code.startsWith("PHOTO")
      ? { photo: err.code }
      : err.fields;
    return errorJson(err.code, status, fields);
  }
  console.error(`[tickets/${scope}]`, err);
  return errorJson("SERVER_ERROR", 500);
}
