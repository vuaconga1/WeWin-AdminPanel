import { NextResponse } from "next/server";
import { compare } from "bcryptjs";
import { firstZodCode, loginBodySchema } from "@/lib/auth-credentials";
import {
  clientIpFromRequest,
  recordAuthEvent,
  userAgentFromRequest,
} from "@/lib/auth-events";
import { prisma } from "@/lib/db";
import { issueLocalSession } from "@/lib/issue-session";
import { isPanelRole } from "@/lib/session";

export const runtime = "nodejs";

/**
 * Panel login against AdminPanel PostgreSQL (ADMIN / OFFICE / ACA / ACCOUNTANT / LEADER).
 * Issues wewin_session (same secret/Domain as sibling WeWIN apps).
 */
export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = loginBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: firstZodCode(parsed.error) },
      { status: 400 },
    );
  }

  const identifier = parsed.data.email;
  const ip = clientIpFromRequest(request);
  const userAgent = userAgentFromRequest(request);

  const user = identifier.includes("@")
    ? await prisma.adminUser.findUnique({
        where: { email: identifier },
        select: {
          id: true,
          email: true,
          username: true,
          fullName: true,
          role: true,
          passwordHash: true,
        },
      })
    : await prisma.adminUser.findUnique({
        where: { username: identifier },
        select: {
          id: true,
          email: true,
          username: true,
          fullName: true,
          role: true,
          passwordHash: true,
        },
      });

  if (!user) {
    await recordAuthEvent({
      event: "LOGIN_FAILED",
      username: identifier.includes("@") ? null : identifier,
      email: identifier.includes("@") ? identifier : null,
      ip,
      userAgent,
      detail: "USER_NOT_FOUND",
    });
    return NextResponse.json({ code: "INVALID_CREDENTIALS" }, { status: 401 });
  }

  const ok = await compare(parsed.data.password, user.passwordHash);
  if (!ok) {
    await recordAuthEvent({
      event: "LOGIN_FAILED",
      userId: user.id,
      username: user.username,
      email: user.email,
      ip,
      userAgent,
      detail: "BAD_PASSWORD",
    });
    return NextResponse.json({ code: "INVALID_CREDENTIALS" }, { status: 401 });
  }

  if (!isPanelRole(user.role)) {
    await recordAuthEvent({
      event: "LOGIN_FAILED",
      userId: user.id,
      username: user.username,
      email: user.email,
      ip,
      userAgent,
      detail: "FORBIDDEN_ROLE",
    });
    return NextResponse.json({ code: "FORBIDDEN_ROLE" }, { status: 403 });
  }

  await issueLocalSession({
    id: user.id,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
  });

  await recordAuthEvent({
    event: "LOGIN",
    userId: user.id,
    username: user.username,
    email: user.email,
    ip,
    userAgent,
  });

  return NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
    },
  });
}
