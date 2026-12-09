import "server-only";

import { prisma } from "@/lib/db";
import { PRODUCT_IDS, type ProductId } from "@/lib/products";
import type { SessionUser } from "@/lib/session";
import { normalizeEmail, normalizeVi } from "@/lib/workspace/constants";
import type { NoticeSlice, SidebarNotices } from "@/lib/sidebar-notices-types";

export type { NoticeSlice, SidebarNotices };

/** Cap name scan used only to attribute tasks to a product tab. */
const TASK_NAME_TAKE = 200;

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

/**
 * Lean counts for sidebar bells. All slices are personal already.
 * Workspace = open tasks assigned to the user.
 * Tickets = unread feature announcements only; open-bug counts stay in the
 * Tickets app itself, not as a sidebar bell (ACA/OFFICE cannot clear them).
 * Product tabs mirror the same two signals when the system / project / task name matches.
 */
export async function getSidebarNotices(
  user: SessionUser,
): Promise<SidebarNotices> {
  const email = normalizeEmail(user.email || "");
  const openTasks = {
    status: { not: "done" as const },
    assignees: { some: { email } },
  };

  const [taskNames, featureGroups] = await Promise.all([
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
  ]);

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
    tickets: ticketNews > 0 ? { work: 0, news: ticketNews } : EMPTY,
    products: productOut,
  };
}
