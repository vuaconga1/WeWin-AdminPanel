import "server-only";
import { canSee, effectivePages } from "@/lib/page-access";
import { prisma } from "@/lib/db";
import { isAdminRole } from "@/lib/roles";
import type { SessionUser } from "@/lib/session";
import {
  canAccessZalo,
  canAccessZaloCampusSlots,
  canAccessZaloDesk,
  canAccessZaloPersonalDesk,
  canManageZaloDeskGrants,
} from "@/lib/zalo-desk/access-client";
import {
  isZaloDeskCampusLabel,
  PERSONAL_DESK_LABEL,
} from "@/lib/zalo-desk/branch-slot";

export {
  canAccessZalo,
  canAccessZaloCampusSlots,
  canAccessZaloDesk,
  canAccessZaloPersonalDesk,
  canManageZaloDeskGrants,
};

/** Only ADMIN creates shared campus slots. */
export function canCreateZaloDeskAccount(role: string | null | undefined): boolean {
  return isAdminRole(role);
}

/** Read current campus from the database; client parameters and old grants cannot widen access. */
export async function getZaloDeskCampus(user: SessionUser): Promise<"NTL" | "XVNT" | null> {
  if (user.role !== "OFFICE") return null;
  const row = await prisma.adminUser.findUnique({
    where: { id: user.id },
    select: { role: true, campus: true },
  });
  return row?.role === "OFFICE" && (row.campus === "NTL" || row.campus === "XVNT")
    ? row.campus : null;
}

function viewerPages(user: SessionUser) {
  return { pages: user.pages ?? effectivePages({ ...user, campus: user.campus }) };
}

async function listCampusAccountIds(user: SessionUser): Promise<string[] | "all"> {
  const campus = user.pages ? user.campus : await getZaloDeskCampus(user);
  const viewer = { pages: user.pages ?? effectivePages({ ...user, campus }) };
  if (isAdminRole(user.role) && canSee(viewer, "zalo.ntl") && canSee(viewer, "zalo.xvnt")) return "all";
  const labels = ["NTL", "XVNT"].filter(label => canSee(viewer, "zalo." + label.toLowerCase()));
  if (!labels.length) return [];
  const accounts = await prisma.zaloDeskAccount.findMany({
    where: { label: { in: labels } },
    select: { id: true },
    orderBy: { id: "asc" },
    take: 100,
  });
  return accounts.map((account) => account.id);
}

async function listPersonalAccountIds(user: SessionUser): Promise<string[]> {
  if (!canSee(viewerPages(user), "zalo.personal")) return [];
  const accounts = await prisma.zaloDeskAccount.findMany({
    where: { ownerUserId: user.id, label: PERSONAL_DESK_LABEL },
    select: { id: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  return accounts.map((account) => account.id);
}

/** Campus grants open every nick labeled with that campus (NTL / XVNT). Personal nicks stay with the owner. */
export async function listAccessibleAccountIds(user: SessionUser): Promise<string[] | "all"> {
  const campus = await listCampusAccountIds(user);
  const personal = await listPersonalAccountIds(user);
  if (campus === "all") {
    const campusAccounts = await prisma.zaloDeskAccount.findMany({
      where: { label: { in: ["NTL", "XVNT"] } },
      select: { id: true },
      take: 100,
    });
    return [...campusAccounts.map((account) => account.id), ...personal];
  }
  return [...campus, ...personal];
}

export async function assertAccountAccess(
  user: SessionUser,
  accountId: string,
): Promise<{ ok: true } | { ok: false; status: 403; code: string }> {
  const access = await listAccessibleAccountIds(user);
  if (access === "all" || access.includes(accountId)) return { ok: true };
  return { ok: false, status: 403, code: "ZALO_DESK_ACCOUNT_FORBIDDEN" };
}

/** Recheck live grants for every recipient, including sockets opened before edits. */
export async function listDeskAccountUserIds(accountId: string, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const [account, users] = await Promise.all([
    prisma.zaloDeskAccount.findUnique({
      where: { id: accountId },
      select: { label: true, ownerUserId: true },
    }),
    prisma.adminUser.findMany({
      where: { id: { in: userIds } },
      select: { id: true, role: true, campus: true, hiddenPages: true, grantedPages: true },
      take: userIds.length,
    }),
  ]);
  if (!account) return [];
  if (account.ownerUserId) {
    return users.filter((user) => {
      if (user.id !== account.ownerUserId) return false;
      return canSee({ pages: effectivePages(user) }, "zalo.personal");
    }).map((user) => user.id);
  }
  const campus = isZaloDeskCampusLabel(account.label)
    ? (account.label.toUpperCase() as "NTL" | "XVNT")
    : null;
  return users.filter(user => {
    const viewer = { pages: effectivePages(user) };
    if (isAdminRole(user.role) && canSee(viewer, "zalo.ntl") && canSee(viewer, "zalo.xvnt")) return true;
    return Boolean(campus && canSee(viewer, "zalo." + campus.toLowerCase()));
  }).map(user => user.id);
}
