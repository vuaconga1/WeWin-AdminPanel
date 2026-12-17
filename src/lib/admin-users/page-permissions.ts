import "server-only";
import { prisma } from "@/lib/db";
import { availableWrites, effectiveAccess, pageGroups } from "@/lib/page-access";
import { normalizeEmail } from "@/lib/workspace/constants";

export async function loadPageAccount(id: string) {
  const [account, settings] = await Promise.all([
    prisma.adminUser.findUnique({
      where: { id },
      select: {
        id: true, username: true, email: true, fullName: true, role: true, campus: true,
        hiddenPages: true, grantedPages: true, updatedAt: true,
      },
    }),
    prisma.workspaceSetting.findUnique({
      where: { id: "default" }, select: { workspaceAdminEmails: true },
    }),
  ]);
  if (!account) return null;
  const workspaceAdmin = settings?.workspaceAdminEmails.map(normalizeEmail).includes(normalizeEmail(account.email));
  return { ...account, workspaceAdmin };
}

export async function loadViewer(id: string) {
  const account = await loadPageAccount(id);
  if (!account) return null;
  const { username, email, fullName, role, campus } = account;
  return { id, username, email, fullName, role, campus, ...effectiveAccess(account) };
}

export async function savePermissions(actorId: string, id: string, selected: string[], updatedAt: string, writes?: string[]) {
  const account = await loadPageAccount(id);
  if (!account) return "NOT_FOUND";
  if (account.updatedAt.toISOString() !== updatedAt) return "STALE_VERSION";
  const groups = pageGroups(account);
  const rules = groups.flatMap(group => group.items).filter(item => item.available);
  if (selected.some(key => !rules.some(item => item.key === key))) return "INVALID_PERMISSION";
  const allowed = availableWrites(groups, selected);
  if (writes?.some(key => !allowed.includes(key))) return "INVALID_PERMISSION";
  if (actorId === id && (!selected.includes("accounts") || (writes && !writes.includes("accounts:update")))) {
    return "SELF_LOCKOUT";
  }
  const hiddenPages = rules.filter(item => item.enabled && !selected.includes(item.key)).map(item => item.key);
  // Older clients submit only pages. Never drop existing action restrictions on those saves.
  const denied = account.hiddenPages.filter(key => key.includes(":") && (!writes || !allowed.includes(key)));
  if (writes) denied.push(...allowed.filter(key => !writes.includes(key)));
  hiddenPages.push(...denied);
  const grantedPages = rules.filter(item => !item.enabled && selected.includes(item.key)).map(item => item.key);
  // Serialize competing admin edits so two admins cannot lock each other out.
  return prisma.$transaction(async tx => {
    const managers = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "AdminUser"
      WHERE "id" IN (${actorId}, ${id}) AND "role" = 'ADMIN'
        AND NOT ("hiddenPages" && ARRAY['accounts', 'accounts:update']::text[])
      ORDER BY "id" FOR UPDATE`;
    if (!managers.some(manager => manager.id === actorId)) return "STALE_VERSION";
    const result = await tx.adminUser.updateMany({
      where: { id, updatedAt: account.updatedAt },
      data: { hiddenPages, grantedPages },
    });
    return result.count ? "OK" : "STALE_VERSION";
  });
}
