import "server-only";
import { listAccessibleAccountIds } from "@/lib/zalo-desk/access";

import { prisma } from "@/lib/db";
import { PRODUCT_IDS, type ProductId } from "@/lib/products";
import { isTeachingRole } from "@/lib/roles";
import type { SessionUser } from "@/lib/session";
import {
  canAccessZalo,
  canAccessZaloDesk,
} from "@/lib/zalo-desk/access-client";
import { normalizeEmail, normalizeVi } from "@/lib/workspace/constants";
import type { NoticeSlice, SidebarNotices } from "@/lib/sidebar-notices-types";

export type { NoticeSlice, SidebarNotices };

/** Cap name scan used only to attribute tasks to a product tab. */
const TASK_NAME_TAKE = 200;

/** First-visit fallback: only surface bugs created in this window. */
const TICKETS_UNSEEN_FALLBACK_MS = 7 * 24 * 60 * 60 * 1000;

export const SIDEBAR_CHANNEL_TICKETS = "tickets";

const EMPTY: NoticeSlice = { work: 0, news: 0 };

function matchProducts(text: string): ProductId[] {
  const s = normalizeVi(text);
  if (!s) return [];
  const hits: ProductId[] = [];
  if (s.includes("ielts")) hits.push("ielts");
  if (s.includes("toeic")) hits.push("toeic");
  if (s.includes("vstep")) hits.push("vstep");
  if (/daily[\s-]?talk/.test(s)) hits.push("dailytalk");
  if (s.includes("chinese") || s.includes("tieng trung")) hits.push("chinese");
  // Placement Test is a tab on the IELTS nav item, not its own sidebar entry.
  if (s.includes("placement")) {
    if (!hits.includes("ielts")) hits.push("ielts");
  } else if (s.includes("cambridge")) hits.push("exam");
  return hits;
}

async function countUnseenBugTickets(userId: string): Promise<number> {
  const cursor = await prisma.sidebarNoticeCursor.findUnique({
    where: {
      userId_channel: { userId, channel: SIDEBAR_CHANNEL_TICKETS },
    },
    select: { seenAt: true },
  });
  const since =
    cursor?.seenAt ?? new Date(Date.now() - TICKETS_UNSEEN_FALLBACK_MS);

  return prisma.bugTicket.count({
    where: {
      createdAt: { gt: since },
      // Reporter already sees the ticket they just filed.
      OR: [{ reporterId: null }, { reporterId: { not: userId } }],
    },
  });
}

async function sumZaloOaUnread(): Promise<number> {
  const agg = await prisma.zaloConversation.aggregate({
    _sum: { unreadCount: true },
  });
  return agg._sum.unreadCount ?? 0;
}

/** Desk unread scoped to nicks the user may operate (ADMIN = all). */
async function sumZaloDeskUnread(user: SessionUser): Promise<number> {
  if (!canAccessZaloDesk(user.role)) return 0;
  const access = await listAccessibleAccountIds(user);
  const agg = await prisma.zaloDeskConversation.aggregate({
    where: access === "all" ? undefined : { accountId: { in: access } },
    _sum: { unreadCount: true },
  });
  return agg._sum.unreadCount ?? 0;
}

/**
 * Lean counts for sidebar bells. All slices are personal already.
 * Workspace = open tasks assigned to the user.
 * Tickets.work = BugTickets newer than the user's tickets watermark (visit /tickets → seen).
 * Tickets.news = unread feature announcements.
 * Zalo.news = OA + Desk unreadCount sum (clears when threads are marked read).
 * Product tabs mirror workspace/features when the system / project / task name matches.
 */
export async function getSidebarNotices(
  user: SessionUser,
): Promise<SidebarNotices> {
  if (isTeachingRole(user.role)) {
    const [work, news] = await Promise.all([
      countUnseenBugTickets(user.id),
      prisma.featureAnnouncement.count({ where: { reads: { none: { userId: user.id } } } }),
    ]);
    return { workspace: EMPTY, tickets: { work, news }, zalo: EMPTY, zaloOa: 0, zaloDesk: 0, products: {} };
  }
  const email = normalizeEmail(user.email || "");
  const openTasks = {
    status: { not: "done" as const },
    assignees: { some: { email } },
  };

  const [taskNames, featureGroups, unseenBugs, zaloOa, zaloDesk] =
    await Promise.all([
      email
        ? prisma.workspaceTask.findMany({
            where: openTasks,
            select: {
              name: true,
              project: { select: { name: true } },
            },
            take: TASK_NAME_TAKE,
          })
        : Promise.resolve(
            [] as { name: string; project: { name: string } | null }[],
          ),
      prisma.featureAnnouncement.groupBy({
        by: ["system"],
        where: { reads: { none: { userId: user.id } } },
        _count: { _all: true },
      }),
      countUnseenBugTickets(user.id),
      canAccessZalo(user.role) ? sumZaloOaUnread() : Promise.resolve(0),
      sumZaloDeskUnread(user),
    ]);
  const zaloUnread = zaloOa + zaloDesk;

  // Only hit count() when the capped scan actually reached the limit.
  const workspaceWork =
    email && taskNames.length === TASK_NAME_TAKE
      ? await prisma.workspaceTask.count({ where: openTasks })
      : taskNames.length;

  const products: Partial<Record<ProductId, NoticeSlice>> = {};

  function addProduct(text: string, kind: keyof NoticeSlice, n: number) {
    if (n <= 0) return;
    for (const id of matchProducts(text)) {
      const cur = products[id] ?? { work: 0, news: 0 };
      cur[kind] += n;
      products[id] = cur;
    }
  }

  for (const row of taskNames) {
    addProduct(`${row.project?.name ?? ""} ${row.name}`, "work", 1);
  }

  let ticketNews = 0;
  for (const row of featureGroups) {
    const n = row._count._all;
    ticketNews += n;
    addProduct(row.system, "news", n);
  }

  const productOut: Partial<Record<ProductId, NoticeSlice>> = {};
  for (const id of PRODUCT_IDS) {
    const slice = products[id];
    if (slice && (slice.work > 0 || slice.news > 0)) productOut[id] = slice;
  }

  return {
    workspace: workspaceWork > 0 ? { work: workspaceWork, news: 0 } : EMPTY,
    tickets: {
      work: unseenBugs,
      news: ticketNews,
    },
    zalo: zaloUnread > 0 ? { work: 0, news: zaloUnread } : EMPTY,
    zaloOa,
    zaloDesk,
    products: productOut,
  };
}

/** Visiting /tickets marks every current bug as seen for this user. */
export async function markTicketsSidebarSeen(userId: string) {
  const now = new Date();
  await prisma.sidebarNoticeCursor.upsert({
    where: {
      userId_channel: { userId, channel: SIDEBAR_CHANNEL_TICKETS },
    },
    create: { userId, channel: SIDEBAR_CHANNEL_TICKETS, seenAt: now },
    update: { seenAt: now },
  });
  return { seenAt: now.toISOString() };
}
