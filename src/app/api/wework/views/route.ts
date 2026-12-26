import { NextResponse } from "next/server";
import { firstZodMessage, saveViewSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { deleteView, listViews, saveView } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET() {
  const auth = await weworkAuth("wework.my-tasks");
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await listViews(auth.user!), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được view.");
  }
}

export async function POST(request: Request) {
  const auth = await weworkAuth("wework.my-tasks", "update");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveViewSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveView(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được view.");
  }
}

export async function DELETE(request: Request) {
  const auth = await weworkAuth("wework.my-tasks", "update");
  if (auth.error) return auth.error;
  const id = new URL(request.url).searchParams.get("id") || "";
  try {
    return NextResponse.json(await deleteView(auth.user!, id), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không xóa được view.");
  }
}
