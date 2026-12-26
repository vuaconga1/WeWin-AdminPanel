import { NextResponse } from "next/server";
import { firstZodMessage, idSchema, importTasksSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { exportTasksCsv, importTasksCsv } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await weworkAuth("wework.spaces");
  if (auth.error) return auth.error;
  const spaceId = new URL(request.url).searchParams.get("spaceId") || "";
  if (!idSchema.safeParse(spaceId).success) {
    return NextResponse.json({ code: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
  }
  try {
    const csv = await exportTasksCsv(auth.user!, spaceId);
    return new NextResponse(csv, {
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=wework-tasks.csv",
      },
    });
  } catch (err) {
    return weworkFail(err, "Không xuất được file.");
  }
}

export async function POST(request: Request) {
  const auth = await weworkAuth("wework.spaces", "create");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = importTasksSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await importTasksCsv(auth.user!, parsed.data), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không nhập được file.");
  }
}
