import { NextResponse } from "next/server";
import {
  authAdmin,
  authPanel,
  errorJson,
  handleError,
  invalidInput,
  NO_STORE,
} from "@/lib/tickets/http";
import { featureSchema, ticketListQuerySchema } from "@/lib/tickets/schemas";
import { createFeature, listFeatures } from "@/lib/tickets/service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { user, error } = await authPanel("features");
  if (error) return error;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = ticketListQuerySchema.safeParse(params);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(
      await listFeatures(user, { month: parsed.data.month, q: parsed.data.q }),
      { headers: NO_STORE },
    );
  } catch (err) {
    return handleError("features:list", err);
  }
}

/** Publish an announcement — ADMIN (IT) only. */
export async function POST(request: Request) {
  const { user, error } = await authAdmin("features", "create");
  if (error) return error;

  const raw = await request.json().catch(() => null);
  if (!raw || typeof raw !== "object") return errorJson("INVALID_INPUT", 400);
  const parsed = featureSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(await createFeature(user, parsed.data), {
      status: 201,
      headers: NO_STORE,
    });
  } catch (err) {
    return handleError("features:create", err);
  }
}
