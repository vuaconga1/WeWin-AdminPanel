import "server-only";
import type { Namespace } from "socket.io";
import { allowedDeskAdmins, listCampusAccountUserIds } from "@/lib/zalo-desk/access";

declare global {
  // eslint-disable-next-line no-var
  var __wewinNotices: Namespace | undefined;
}

/** New bugs exclude their reporter. Feature announcements use the same audience as the sidebar. */
export function notifyTicketTabs(reporterId?: string) {
  const notices = globalThis.__wewinNotices;
  if (!notices) return;
  const audience = reporterId ? notices.except(`user:${reporterId}`) : notices;
  audience.to("tickets").emit("notice:new", "tickets");
}

export function notifyOaTabs() {
  globalThis.__wewinNotices?.to("zalo").emit("notice:new", "zaloOa");
}

export async function notifyDeskTabs(accountId: string) {
  const notices = globalThis.__wewinNotices;
  if (!notices?.sockets.size) return;
  try {
    const sockets = await notices.fetchSockets();
    const officeIds = [...new Set(sockets.filter(socket => socket.data.user?.role === "OFFICE")
      .map(socket => socket.data.user.id as string))];
    const admins = await allowedDeskAdmins(accountId, sockets.map(socket => socket.data.user));
    const userIds = [...admins, ...await listCampusAccountUserIds(accountId, officeIds)];
    if (userIds.length) {
      notices.to(userIds.map(id => `user:${id}`)).emit("notice:new", "zaloDesk");
    }
  } catch {
    // Fail closed. The authenticated sidebar count remains the fallback.
  }
}
