import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { DESK_OPERATOR_COLOR_OPTIONS, DESK_OPERATOR_NICKNAME_LIMIT } from "@/lib/zalo-desk/operator-appearance";
import { getDeskOperatorProfile, updateDeskOperatorProfile } from "@/lib/zalo-desk/operator-profile";

export const runtime = "nodejs";

const profileSchema = z.strictObject({
  nickname: z.string().trim().max(DESK_OPERATOR_NICKNAME_LIMIT).nullable().transform(value => value || null),
  color: z.enum(DESK_OPERATOR_COLOR_OPTIONS).nullable(),
});

export async function GET() {
  const auth = await requireZaloDeskApi("update");
  if (!auth.ok) return auth.response;

  const profile = await getDeskOperatorProfile(auth.user.id);
  if (!profile) return jsonError("NOT_FOUND", 404);
  return NextResponse.json({ profile }, { headers: NO_STORE });
}

export async function PATCH(request: Request) {
  const auth = await requireZaloDeskApi("update");
  if (!auth.ok) return auth.response;

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  try {
    const profile = await updateDeskOperatorProfile(auth.user.id, parsed.data);
    return NextResponse.json({ profile }, { headers: NO_STORE });
  } catch (error) {
    console.error("[zalo-desk/operator-profile] update failed", error);
    return jsonError("OPERATOR_PROFILE_UPDATE_FAILED", 500);
  }
}
