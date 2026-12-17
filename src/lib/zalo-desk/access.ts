import "server-only";
import { canSee } from "@/lib/page-access";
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

/** ADMIN sees all nicks; OFFICE sees the shared nick for their current campus. */
export async function listAccessibleAccountIds(user: SessionUser): Promise<string[] | "all"> {
  if (isAdminRole(user.role)) {
    if (!user.pages || (canSee(user, "zalo.ntl") && canSee(user, "zalo.xvnt"))) return "all";
    const labels = ["NTL", "XVNT"].filter(label => canSee(user, "zalo." + label.toLowerCase()));
    const rows = await prisma.zaloDeskAccount.findMany({
      where: { label: { in: labels } }, select: { id: true }, orderBy: { id: "asc" }, take: 1,
    });
    return rows.map(row => row.id);
  }
  if (!canAccessZaloDesk(user.role)) return [];
  const campus = await getZaloDeskCampus(user);
  if (!campus || (user.pages && !canSee(user, "zalo." + campus.toLowerCase()))) return [];
  const accounts = await prisma.zaloDeskAccount.findMany({
    where: { label: campus },
    select: { id: true },
    orderBy: { id: "asc" },
    take: 1,
  });
  return accounts.map((account) => account.id);
}

export async function assertAccountAccess(
  user: SessionUser,
  accountId: string,
): Promise<{ ok: true } | { ok: false; status: 403; code: string }> {
  const access = await listAccessibleAccountIds(user);
  if (access === "all" || access.includes(accountId)) return { ok: true };
  return { ok: false, status: 403, code: "ZALO_DESK_ACCOUNT_FORBIDDEN" };
}

/** Restricted ADMIN sockets must only receive the enabled campus. */
export async function allowedDeskAdmins(
  accountId: string,
  users: { role: string; id: string; hiddenPages?: string[] }[],
) {
  const admins = users.filter(user => user.role === "ADMIN");
  const restricted = (user: typeof admins[number]) =>
    user.hiddenPages?.some(key => key === "zalo.ntl" || key === "zalo.xvnt");
  const account = admins.some(restricted) ? await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId }, select: { label: true },
  }) : null;
  return admins.filter(user => !restricted(user) ||
    ((account?.label === "NTL" || account?.label === "XVNT") &&
      !user.hiddenPages?.includes("zalo." + account.label.toLowerCase()))).map(user => user.id);
}

/** Resolve current OFFICE recipients in a batch for realtime and sidebar delivery. */
export async function listCampusAccountUserIds(accountId: string, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const account = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId }, select: { label: true },
  });
  if (account?.label !== "NTL" && account?.label !== "XVNT") return [];
  const canonical = await prisma.zaloDeskAccount.findFirst({
    where: { label: account.label }, orderBy: { id: "asc" }, select: { id: true },
  });
  if (canonical?.id !== accountId) return [];
  const users = await prisma.adminUser.findMany({
    where: { id: { in: userIds }, role: "OFFICE", campus: account.label,
      NOT: { hiddenPages: { has: "zalo." + account.label.toLowerCase() } } },
    select: { id: true },
    take: userIds.length,
  });
  return users.map(user => user.id);
}
