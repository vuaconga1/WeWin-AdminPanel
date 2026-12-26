import { after, NextResponse } from "next/server";
import { firstZodMessage, idSchema, patchTaskSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { flushWeworkMail } from "@/lib/wework/mail";
import { deleteTask, getTaskDetail, patchTask } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await getTaskDetail(auth.user!, id), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được công việc.");
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = patchTaskSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    const body = await patchTask(auth.user!, id, parsed.data);
    after(flushWeworkMail);
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được công việc.");
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework.spaces", "delete");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await deleteTask(auth.user!, id), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không xóa được công việc.");
  }
}
