import "server-only";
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

/** Create nick slots: ADMIN always; OFFICE may create personal nicks only. */
export function canCreateZaloDeskAccount(role: string | null | undefined): boolean {
  return canAccessZaloDesk(role);
}

/**
 * ADMIN sees all nicks. Others only granted accounts.
 * Returns account ids the user may operate.
 */
export async function listAccessibleAccountIds(user: SessionUser): Promise<string[] | "all"> {
  if (isAdminRole(user.role)) return "all";
  const grants = await prisma.zaloDeskAccountGrant.findMany({
    where: { userId: user.id },
    select: { accountId: true },
  });
  return grants.map((g) => g.accountId);
}

export async function assertAccountAccess(
  user: SessionUser,
  accountId: string,
): Promise<{ ok: true } | { ok: false; status: 403; code: string }> {
  if (!canAccessZaloDesk(user.role)) {
    return { ok: false, status: 403, code: "ZALO_DESK_FORBIDDEN" };
  }
  if (isAdminRole(user.role)) return { ok: true };
  const grant = await prisma.zaloDeskAccountGrant.findUnique({
    where: { accountId_userId: { accountId, userId: user.id } },
    select: { id: true },
  });
  if (!grant) return { ok: false, status: 403, code: "ZALO_DESK_ACCOUNT_FORBIDDEN" };
  return { ok: true };
}
