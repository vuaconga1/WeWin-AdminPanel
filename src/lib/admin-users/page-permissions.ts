import "server-only";
import { prisma } from "@/lib/db";
import { effectivePages, pageGroups } from "@/lib/page-access";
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
  return { id, username, email, fullName, role, campus, pages: effectivePages(account) };
}

export async function savePermissions(actorId: string, id: string, selected: string[], updatedAt: string) {
  const account = await loadPageAccount(id);
  if (!account) return "NOT_FOUND";
  if (account.updatedAt.toISOString() !== updatedAt) return "STALE_VERSION";
  const rules = pageGroups(account).flatMap(group => group.items).filter(item => item.available);
  if (selected.some(key => !rules.some(item => item.key === key))) return "INVALID_PERMISSION";
  if (actorId === id && !selected.includes("accounts")) return "SELF_LOCKOUT";
  const hiddenPages = rules.filter(item => item.enabled && !selected.includes(item.key)).map(item => item.key);
  const grantedPages = rules.filter(item => !item.enabled && selected.includes(item.key)).map(item => item.key);
  // Serialize competing admin edits so two admins cannot lock each other out.
  return prisma.$transaction(async tx => {
    const managers = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "AdminUser"
      WHERE "id" IN (${actorId}, ${id}) AND "role" = 'ADMIN'
        AND NOT ('accounts' = ANY("hiddenPages"))
      ORDER BY "id" FOR UPDATE`;
    if (!managers.some(manager => manager.id === actorId)) return "STALE_VERSION";
    const result = await tx.adminUser.updateMany({
      where: { id, updatedAt: account.updatedAt },
      data: { hiddenPages, grantedPages },
    });
    return result.count ? "OK" : "STALE_VERSION";
  });
}
