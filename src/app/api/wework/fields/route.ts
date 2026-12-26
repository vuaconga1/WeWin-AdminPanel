import { NextResponse } from "next/server";
import { firstZodMessage, saveFieldSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { saveCustomField } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await weworkAuth("wework.spaces", "update");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveFieldSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveCustomField(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được trường tùy chỉnh.");
  }
}
