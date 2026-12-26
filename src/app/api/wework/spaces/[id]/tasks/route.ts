import { NextResponse } from "next/server";
import { firstZodMessage, idSchema, spaceTasksQuerySchema } from "@/lib/wework/schemas";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { listSpaceTasks } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
  }
  const url = new URL(request.url);
  const parsed = spaceTasksQuerySchema.safeParse({
    view: url.searchParams.get("view") || "list",
    listId: url.searchParams.get("listId") || "",
    q: url.searchParams.get("q") || "",
    status: url.searchParams.get("status") || "",
    cursor: url.searchParams.get("cursor") || "",
    from: url.searchParams.get("from") || "",
    to: url.searchParams.get("to") || "",
  });
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await listSpaceTasks(auth.user!, id, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được công việc.");
  }
}
