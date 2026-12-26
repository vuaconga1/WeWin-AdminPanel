import { NextResponse } from "next/server";
import { firstZodMessage, saveSpaceSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { getWeworkBootstrap, saveSpace } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET() {
  const auth = await weworkAuth("wework.spaces");
  if (auth.error) return auth.error;
  try {
    const boot = await getWeworkBootstrap(auth.user!);
    return NextResponse.json({ items: boot.spaces }, { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được danh sách.");
  }
}

export async function POST(request: Request) {
  const auth = await weworkAuth("wework.spaces", "create");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveSpaceSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveSpace(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được phòng ban hoặc dự án.");
  }
}
