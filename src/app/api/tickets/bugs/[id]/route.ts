import { NextResponse } from "next/server";
import {
  authAdmin,
  authPanel,
  errorJson,
  handleError,
  invalidInput,
  isValidId,
  NO_STORE,
} from "@/lib/tickets/http";
import { bugUpdateSchema } from "@/lib/tickets/schemas";
import { getBugDetail, updateBug } from "@/lib/tickets/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  const { error } = await authPanel("bugs");
  if (error) return error;
  const { id } = await ctx.params;
  if (!isValidId(id)) return errorJson("NOT_FOUND", 404);

  try {
    return NextResponse.json(await getBugDetail(id), { headers: NO_STORE });
  } catch (err) {
    return handleError("bugs:get", err);
  }
}

/** IT triage (status / owner / resolution) — ADMIN only. */
export async function PATCH(request: Request, ctx: Ctx) {
  const { user, error } = await authAdmin("bugs", "update");
  if (error) return error;
  const { id } = await ctx.params;
  if (!isValidId(id)) return errorJson("NOT_FOUND", 404);

  const raw = await request.json().catch(() => null);
  const parsed = bugUpdateSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(await updateBug(user, id, parsed.data), {
      headers: NO_STORE,
    });
  } catch (err) {
    return handleError("bugs:update", err);
  }
}
