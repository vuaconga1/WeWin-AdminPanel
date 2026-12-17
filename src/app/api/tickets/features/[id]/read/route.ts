import { NextResponse } from "next/server";
import {
  authPanel,
  errorJson,
  handleError,
  invalidInput,
  isValidId,
  NO_STORE,
} from "@/lib/tickets/http";
import { featureReadSchema } from "@/lib/tickets/schemas";
import { setFeatureRead } from "@/lib/tickets/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { user, error } = await authPanel("features");
  if (error) return error;
  const { id } = await ctx.params;
  if (!isValidId(id)) return errorJson("NOT_FOUND", 404);

  const raw = await request.json().catch(() => null);
  const parsed = featureReadSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    await setFeatureRead(user, id, parsed.data.read);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return handleError("features:read", err);
  }
}
