import { NextResponse } from "next/server";
import {
  clientIpFromRequest,
  recordAuthEvent,
  userAgentFromRequest,
} from "@/lib/auth-events";
import { clearSessionCookies, getSessionUser } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (user) {
    await recordAuthEvent({
      event: "LOGOUT",
      userId: user.id,
      username: user.username,
      email: user.email,
      ip: clientIpFromRequest(request),
      userAgent: userAgentFromRequest(request),
    });
  }

  await clearSessionCookies();
  const origin =
    process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim() ||
    new URL(request.url).origin;
  const res = NextResponse.redirect(new URL("/login", origin), 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
