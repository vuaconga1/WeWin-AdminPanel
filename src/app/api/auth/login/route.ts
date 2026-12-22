import { NextResponse } from "next/server";
import { compare } from "bcryptjs";
import { firstZodCode, loginBodySchema } from "@/lib/auth-credentials";
import {
  clientIpFromRequest,
  recordAuthEvent,
  userAgentFromRequest,
} from "@/lib/auth-events";
import { loadViewer } from "@/lib/admin-users/page-permissions";
import { prisma } from "@/lib/db";
import { issueLocalSession } from "@/lib/issue-session";
import { canSee } from "@/lib/page-access";
import { isPanelRole } from "@/lib/session";
import { scheduleOaHistorySync } from "@/lib/zalo/history-sync";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Panel login against AdminPanel PostgreSQL
 * (ADMIN / OFFICE / ACA / MARKETING / ACCOUNTANT / LEADER / TEACHER / TA).
 * Issues wewin_session (same secret/Domain as sibling WeWIN apps).
 */
export async function POST(request: Request) {
  const raw = await request.json().catch(() => null);
  const parsed = loginBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { code: firstZodCode(parsed.error) },
      { status: 400, headers: NO_STORE },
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
    return NextResponse.json(
      { code: "INVALID_CREDENTIALS" },
      { status: 401, headers: NO_STORE },
    );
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
    return NextResponse.json(
      { code: "INVALID_CREDENTIALS" },
      { status: 401, headers: NO_STORE },
    );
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
    return NextResponse.json(
      { code: "FORBIDDEN_ROLE" },
      { status: 403, headers: NO_STORE },
    );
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

  void loadViewer(user.id)
    .then((viewer) => {
      if (viewer && canSee(viewer, "zalo.oa")) {
        scheduleOaHistorySync("login");
      }
    })
    .catch(() => {
      /* login must not fail if OA history sync cannot start */
    });

  return NextResponse.json(
    {
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
      },
    },
    { headers: NO_STORE },
  );
}
