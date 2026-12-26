import { NextResponse } from "next/server";
import { firstZodMessage, idSchema, saveSpaceSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { getSpaceDetail, saveSpace } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await getSpaceDetail(auth.user!, id), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được chi tiết.");
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework.spaces", "update");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveSpaceSchema.safeParse({ ...raw, id });
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveSpace(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không cập nhật được.");
  }
}
