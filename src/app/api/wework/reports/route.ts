import { NextResponse } from "next/server";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { getReports } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await weworkAuth("wework.reports");
  if (auth.error) return auth.error;
  const spaceId = new URL(request.url).searchParams.get("spaceId") || undefined;
  try {
    return NextResponse.json(await getReports(auth.user!, spaceId), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được báo cáo.");
  }
}
