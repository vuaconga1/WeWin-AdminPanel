import { NextResponse } from "next/server";
import { weworkAuth, weworkFail, NO_STORE } from "@/lib/wework/http";
import { getWeworkBootstrap } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function GET() {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await getWeworkBootstrap(auth.user!), { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không tải được Quản lý công việc.");
  }
}
