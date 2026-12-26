import { NextResponse } from "next/server";
import { firstZodMessage, saveTemplateSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { listTemplates, saveTemplate } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET() {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await listTemplates(auth.user!), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được mẫu.");
  }
}

export async function POST(request: Request) {
  const auth = await weworkAuth("wework.spaces", "create");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveTemplate(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được mẫu.");
  }
}
