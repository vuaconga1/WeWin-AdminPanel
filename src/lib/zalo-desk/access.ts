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

/** Explicit campus grants select that campus's canonical shared nick. */
export async function listAccessibleAccountIds(user: SessionUser): Promise<string[] | "all"> {
  const campus = user.pages ? user.campus : await getZaloDeskCampus(user);
  const viewer = { pages: user.pages ?? effectivePages({ ...user, campus }) };
  if (isAdminRole(user.role) && canSee(viewer, "zalo.ntl") && canSee(viewer, "zalo.xvnt")) return "all";
  const labels = ["NTL", "XVNT"].filter(label => canSee(viewer, "zalo." + label.toLowerCase()));
  const accounts = await Promise.all(labels.map(label => prisma.zaloDeskAccount.findFirst({
    where: { label }, select: { id: true }, orderBy: { id: "asc" },
  })));
  return accounts.flatMap(account => account ? [account.id] : []);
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
    prisma.zaloDeskAccount.findUnique({ where: { id: accountId }, select: { label: true } }),
    prisma.adminUser.findMany({
      where: { id: { in: userIds } },
      select: { id: true, role: true, campus: true, hiddenPages: true, grantedPages: true },
      take: userIds.length,
    }),
  ]);
  if (!account) return [];
  const campus = account.label === "NTL" || account.label === "XVNT" ? account.label : null;
  const canonical = campus ? await prisma.zaloDeskAccount.findFirst({
    where: { label: campus }, orderBy: { id: "asc" }, select: { id: true },
  }) : null;
  return users.filter(user => {
    const viewer = { pages: effectivePages(user) };
    if (isAdminRole(user.role) && canSee(viewer, "zalo.ntl") && canSee(viewer, "zalo.xvnt")) return true;
    return campus && canonical?.id === accountId && canSee(viewer, "zalo." + campus.toLowerCase());
  }).map(user => user.id);
}
