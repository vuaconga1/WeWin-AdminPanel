import { NextResponse } from "next/server";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { addAttachment } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ code: "INVALID_INPUT", message: "Cần chọn file." }, { status: 400, headers: NO_STORE });
  }
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    return NextResponse.json(
      await addAttachment(auth.user!, id, { name: file.name, type: file.type || "application/octet-stream", bytes }),
      { headers: NO_STORE },
    );
  } catch (err) {
    return weworkFail(err, "Không tải được file.");
  }
}
