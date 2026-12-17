// Run: node --conditions=react-server --import tsx scripts/test-zalo-desk-access.ts
import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import { assertAccountAccess, listAccessibleAccountIds, canCreateZaloDeskAccount } from "../src/lib/zalo-desk/access";
import { parseZaloHubTab, matchDeskAccountForBranch } from "../src/lib/zalo-desk/branch-slot";
import { publishDeskMessageNew } from "../src/lib/zalo-desk/realtime";
import { canAccessWeWinAgent } from "../src/lib/wewin-agent-access";
import type { SessionUser } from "../src/lib/session";

async function main() {
  const campuses = new Map<string, string | null>([["tan", "NTL"], ["minh", "NTL"], ["thu", "XVNT"], ["unassigned", null]]);
  const user = (id: string, role = "OFFICE"): SessionUser => ({ id, role, username: id, email: null, fullName: null });
  const grants = new Map<string, string[]>();
  const originalUser = prisma.adminUser.findUnique;
  const originalAccounts = prisma.zaloDeskAccount.findMany;
  const originalAccount = prisma.zaloDeskAccount.findUnique;
  const originalCanonical = prisma.zaloDeskAccount.findFirst;
  const originalUsers = prisma.adminUser.findMany;
  prisma.zaloDeskAccount.findUnique = (async ({ where }: { where: { id: string } }) => ({ label: where.id.replace("nick-", "") })) as typeof originalAccount;
  prisma.zaloDeskAccount.findFirst = (async ({ where }: { where: { label: string } }) => ({ id: `nick-${where.label}` })) as typeof originalCanonical;
  prisma.adminUser.findMany = (async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map(id => ({
    id, role: id === "admin" ? "ADMIN" : id === "guest" ? "MARKETING" : "OFFICE",
    campus: campuses.get(id), hiddenPages: [], grantedPages: grants.get(id) ?? [],
  }))) as typeof originalUsers;
  prisma.adminUser.findUnique = (async ({ where }: { where: { id: string } }) => ({ role: "OFFICE", campus: campuses.get(where.id) ?? null })) as typeof originalUser;
  prisma.zaloDeskAccount.findMany = (async ({ where }: { where: { label: string } }) => [{ id: `nick-${where.label}` }]) as typeof originalAccounts;
  try {
    assert.deepEqual(await listAccessibleAccountIds(user("tan")), ["nick-NTL"]);
    assert.deepEqual(await listAccessibleAccountIds(user("minh")), ["nick-NTL"]);
    assert.deepEqual(await listAccessibleAccountIds(user("thu")), ["nick-XVNT"]);
    assert.deepEqual(await listAccessibleAccountIds(user("unassigned")), []);
    assert.equal((await assertAccountAccess(user("tan"), "nick-XVNT")).ok, false);
    assert.equal((await assertAccountAccess(user("tan"), "personal-granted-nick")).ok, false);
    for (const role of ["ACA", "MARKETING", "TEACHER", "TA", "ACCOUNTANT", "LEADER"]) {
      assert.deepEqual(await listAccessibleAccountIds(user("tan", role)), []);
      assert.equal((await assertAccountAccess(user("tan", role), "nick-NTL")).ok, false);
    }
    assert.equal(await listAccessibleAccountIds(user("admin", "ADMIN")), "all");
    assert.deepEqual(await listAccessibleAccountIds({ ...user("tan"), pages: ["zalo.ntl", "zalo.xvnt"] }), ["nick-NTL", "nick-XVNT"]);
    assert.deepEqual(await listAccessibleAccountIds({ ...user("guest", "MARKETING"), pages: ["zalo.xvnt"] }), ["nick-XVNT"]);
    assert.equal((await assertAccountAccess({ ...user("guest", "MARKETING"), pages: ["zalo.xvnt"] }, "nick-NTL")).ok, false);
    assert.equal(canCreateZaloDeskAccount("OFFICE"), false);
    assert.equal(canCreateZaloDeskAccount("ADMIN"), true);
    for (const raw of [undefined, "desk", "ntl", "xvnt", "unexpected"]) {
      assert.equal(parseZaloHubTab(raw, { canCampus: true, campus: "NTL", canPersonalDesk: false }), "ntl");
      assert.equal(parseZaloHubTab(raw, { canCampus: true, campus: "XVNT", canPersonalDesk: false }), "xvnt");
    }
    assert.equal(parseZaloHubTab("desk", { canCampus: false, canPersonalDesk: false }), "oa");
    assert.equal(parseZaloHubTab("oa", { canCampus: true, campus: "NTL", canPersonalDesk: false }), "oa");
    const account = (id: string, label: string) => ({ id, label, status: "CONNECTED", displayName: null });
    assert.equal(matchDeskAccountForBranch([account("b", "NTL"), account("a", "NTL")], "NTL")?.id, "a");
    assert.equal(matchDeskAccountForBranch([account("a", "Personal NTL")], "NTL"), null);
    for (const role of ["ADMIN", "ACA", "OFFICE", "MARKETING"]) assert.equal(canAccessWeWinAgent(role), true);
    for (const role of ["LEADER", "TEACHER", "TA", "ACCOUNTANT"]) assert.equal(canAccessWeWinAgent(role), false);

    const received: string[] = [];
    const users = [user("tan"), user("minh"), user("thu"), user("unassigned"), user("admin", "ADMIN")];
    globalThis.__wewinZaloDeskIo = {
      fetchSockets: async () => users.map(u => ({ data: { user: u }, emit: () => received.push(u.id) })),
    } as unknown as NonNullable<typeof globalThis.__wewinZaloDeskIo>;
    const message = { conversation: { accountId: "nick-NTL" } } as Parameters<typeof publishDeskMessageNew>[0];
    publishDeskMessageNew(message);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(received.sort(), ["admin", "minh", "tan"]);
    campuses.set("tan", "XVNT");
    received.length = 0;
    publishDeskMessageNew(message);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(received.sort(), ["admin", "minh"], "Changing campus immediately revokes delivery to an existing socket");
    users.push(user("guest", "MARKETING"));
    grants.set("guest", ["zalo.ntl"]);
    received.length = 0;
    publishDeskMessageNew(message);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(received.sort(), ["admin", "guest", "minh"]);
    grants.delete("guest");
    received.length = 0;
    publishDeskMessageNew(message);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(received.sort(), ["admin", "minh"], "Revoking an extra campus grant stops an existing socket");
    console.log("Shared campus access, cross-campus denial, legacy grant exclusion, tabs, agent roles and realtime revocation passed.");
  } finally {
    prisma.adminUser.findUnique = originalUser;
    prisma.zaloDeskAccount.findMany = originalAccounts;
    prisma.zaloDeskAccount.findUnique = originalAccount;
    prisma.zaloDeskAccount.findFirst = originalCanonical;
    prisma.adminUser.findMany = originalUsers;
    globalThis.__wewinZaloDeskIo = undefined;
    await prisma.$disconnect();
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
