import { NextResponse } from "next/server";
import {
  authAdmin,
  errorJson,
  handleError,
  invalidInput,
  isValidId,
  NO_STORE,
} from "@/lib/tickets/http";
import { featureSchema } from "@/lib/tickets/schemas";
import { deleteFeature, updateFeature } from "@/lib/tickets/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  const { error } = await authAdmin("features", "update");
  if (error) return error;
  const { id } = await ctx.params;
  if (!isValidId(id)) return errorJson("NOT_FOUND", 404);

  const raw = await request.json().catch(() => null);
  if (!raw || typeof raw !== "object") return errorJson("INVALID_INPUT", 400);
  const parsed = featureSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    await updateFeature(id, parsed.data);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return handleError("features:update", err);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const { error } = await authAdmin("features", "delete");
  if (error) return error;
  const { id } = await ctx.params;
  if (!isValidId(id)) return errorJson("NOT_FOUND", 404);

  try {
    await deleteFeature(id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return handleError("features:delete", err);
  }
}
