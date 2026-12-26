import { NextResponse } from "next/server";
import { firstZodMessage, reorderListsSchema, saveListSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { reorderLists, saveList } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework.spaces", "update");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  if (Array.isArray(raw.ids)) {
    const parsed = reorderListsSchema.safeParse({ spaceId: id, ids: raw.ids });
    if (!parsed.success) {
      return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
    }
    try {
      return NextResponse.json(await reorderLists(auth.user!, id, parsed.data.ids), { headers: NO_STORE });
    } catch (err) {
      return weworkFail(err, "Không sắp xếp được nhóm công việc.");
    }
  }
  const parsed = saveListSchema.safeParse({ ...raw, spaceId: id });
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await saveList(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không lưu được nhóm công việc.");
  }
}
