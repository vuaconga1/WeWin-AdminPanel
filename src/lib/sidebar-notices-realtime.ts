import "server-only";
import type { Namespace } from "socket.io";
import { prisma } from "@/lib/db";

declare global {
  // eslint-disable-next-line no-var
  var __wewinNotices: Namespace | undefined;
}

/** New bugs exclude their reporter. Feature announcements use the same audience as the sidebar. */
export function notifyTicketTabs(reporterId?: string) {
  const notices = globalThis.__wewinNotices;
  if (!notices) return;
  const audience = reporterId ? notices.except(`user:${reporterId}`) : notices;
  audience.emit("notice:new", "tickets");
}

export function notifyOaTabs() {
  globalThis.__wewinNotices?.to("zalo").emit("notice:new", "zaloOa");
}

export async function notifyDeskTabs(accountId: string) {
  const notices = globalThis.__wewinNotices;
  if (!notices?.sockets.size) return;
  notices.to("desk:admin").emit("notice:new", "zaloDesk");
  try {
    // Recheck grants at delivery time so removing a grant takes effect without reconnecting.
    const grants = await prisma.zaloDeskAccountGrant.findMany({
      where: { accountId },
      select: { userId: true },
    });
    if (grants.length) {
      notices.to(grants.map(g => `desk:office:${g.userId}`)).emit("notice:new", "zaloDesk");
    }
  } catch {
    // Fail closed. The authenticated sidebar count remains the fallback.
  }
}
