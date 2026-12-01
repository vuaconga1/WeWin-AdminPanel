import "server-only";
import type { AdminAuthEventType } from "@prisma/client";
import { prisma } from "@/lib/db";

const MAX_UA = 512;
const MAX_IP = 64;
const MAX_DETAIL = 200;
const MAX_IDENTIFIER = 128;

export function clientIpFromRequest(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, MAX_IP);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, MAX_IP);
  return null;
}

export function userAgentFromRequest(request: Request): string | null {
  const ua = request.headers.get("user-agent")?.trim();
  if (!ua) return null;
  return ua.slice(0, MAX_UA);
}

type RecordAuthEventInput = {
  event: AdminAuthEventType;
  userId?: string | null;
  username?: string | null;
  email?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  detail?: string | null;
};

/** Best-effort audit write — never throws to callers. */
export async function recordAuthEvent(
  input: RecordAuthEventInput,
): Promise<void> {
  try {
    await prisma.adminAuthEvent.create({
      data: {
        event: input.event,
        userId: input.userId ?? null,
        username: input.username?.trim().slice(0, MAX_IDENTIFIER) || null,
        email: input.email?.trim().toLowerCase().slice(0, MAX_IDENTIFIER) || null,
        ip: input.ip?.slice(0, MAX_IP) || null,
        userAgent: input.userAgent?.slice(0, MAX_UA) || null,
        detail: input.detail?.trim().slice(0, MAX_DETAIL) || null,
      },
    });
  } catch (err) {
    console.error("[auth-events] failed to record", err);
  }
}
