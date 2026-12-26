import { NextResponse } from "next/server";
import { applyTemplateSchema, firstZodMessage } from "@/lib/wework/schemas";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { applyTemplate } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework.spaces", "create");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const raw = await request.json().catch(() => ({}));
  const parsed = applyTemplateSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await applyTemplate(auth.user!, id, parsed.data.name), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tạo được từ mẫu.");
  }
}
