import { NextResponse } from "next/server";
import {
  authPanel,
  handleError,
  invalidInput,
  NO_STORE,
} from "@/lib/tickets/http";
import { featureReadAllSchema } from "@/lib/tickets/schemas";
import { markAllFeaturesRead } from "@/lib/tickets/service";

export const runtime = "nodejs";

/** Opening the features tab counts as read — any panel user, no payload. */
export async function POST(request: Request) {
  const { user, error } = await authPanel("features");
  if (error) return error;

  const raw = (await request.json().catch(() => null)) ?? {};
  const parsed = featureReadAllSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(await markAllFeaturesRead(user), {
      headers: NO_STORE,
    });
  } catch (err) {
    return handleError("features:read-all", err);
  }
}
