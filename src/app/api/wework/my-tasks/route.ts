import { NextResponse } from "next/server";
import { firstZodMessage, myTasksQuerySchema } from "@/lib/wework/schemas";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { listMyTasks } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await weworkAuth("wework.my-tasks");
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const parsed = myTasksQuerySchema.safeParse({
    scope: url.searchParams.get("scope") || "assigned",
    groupBy: url.searchParams.get("groupBy") || "due",
    q: url.searchParams.get("q") || "",
    status: url.searchParams.get("status") || "",
    spaceId: url.searchParams.get("spaceId") || "",
    cursor: url.searchParams.get("cursor") || "",
  });
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await listMyTasks(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được công việc của bạn.");
  }
}
