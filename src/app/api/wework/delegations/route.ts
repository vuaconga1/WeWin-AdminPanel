import { NextResponse } from "next/server";
import { firstZodMessage, saveDelegatesSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { listDelegates, saveDelegates } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET() {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await listDelegates(auth.user!), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được ủy quyền.");
  }
}

export async function PUT(request: Request) {
  const auth = await weworkAuth("wework.my-tasks", "update");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveDelegatesSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveDelegates(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được ủy quyền.");
  }
}
