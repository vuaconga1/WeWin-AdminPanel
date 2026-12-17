// Run against a fresh local database after db:deploy, with WEWIN_TEST_DB=1.
// node --conditions=react-server --import tsx scripts/test-workspace-assignment.ts
import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import { saveWorkspaceRecord } from "../src/lib/workspace/service";
import { deliverAssignments } from "../src/lib/workspace/assignment-mail";
import { loadViewer, savePermissions } from "../src/lib/admin-users/page-permissions";

async function main() {
  assert.equal(process.env.WEWIN_TEST_DB, "1");
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  assert.equal(await prisma.adminUser.count(), 0, "Use an empty disposable test database");
  assert.equal(await prisma.workspaceAssignmentMail.count(), 0);
  const originalFetch = globalThis.fetch;
  const mail: { to: string[]; html: string; key: string }[] = [];
  let retry = false;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails");
    mail.push({ ...JSON.parse(String(init?.body)), key: new Headers(init?.headers).get("Idempotency-Key") });
    return new Response("", { status: retry ? 503 : 200 });
  };
  process.env.RESEND_API_KEY = "mock-only";
  try {
    const alice = "alice@example.test";
    const bob = "bob@example.test";
    const other = "unlinked@example.test";
    const admin = await prisma.adminUser.create({ data: {
      username: "admin", role: "ADMIN", passwordHash: "test", email: "admin@example.test",
    }, select: { id: true, updatedAt: true } });
    const actor = await loadViewer(admin.id);
    assert.ok(actor);
    assert.equal(await savePermissions(admin.id, admin.id, [], admin.updatedAt.toISOString()), "SELF_LOCKOUT");
    const second = await prisma.adminUser.create({ data: {
      username: "second", role: "ADMIN", passwordHash: "test", email: "second@example.test",
    }, select: { id: true, updatedAt: true } });
    assert.equal(await savePermissions(admin.id, second.id, ["logs"], second.updatedAt.toISOString()), "OK");
    assert.equal(await savePermissions(second.id, admin.id, ["logs"], admin.updatedAt.toISOString()), "STALE_VERSION");
    for (const email of [alice, bob]) {
      const account = await prisma.adminUser.create({ data: {
        username: email.split("@")[0], role: "OFFICE", email, passwordHash: "test",
      }, select: { id: true, updatedAt: true } });
      const timestamp = account.updatedAt.toISOString();
      assert.equal(await savePermissions(admin.id, account.id, ["accounts"], timestamp), "INVALID_PERMISSION");
      assert.equal(await savePermissions(admin.id, account.id, ["academic", "workspace.my-tasks"], timestamp), "OK");
      assert.equal(await savePermissions(admin.id, account.id, [], timestamp), "STALE_VERSION");
      assert.deepEqual((await loadViewer(account.id))?.pages, ["workspace.my-tasks", "academic"]);
    }
    await prisma.hrStaff.createMany({ data: [alice, bob, other].map(email => ({ email, fullName: email })) });
    const team = await prisma.workspaceTeam.create({
      data: { id: "test-team", name: "IT", leaderEmail: actor.email, versionToken: "1" },
      select: { id: true },
    });
    const input = {
      name: "Review <report> & sign", teamId: team.id, assignees: [alice, alice.toUpperCase(), other],
      start: "2026-12-17", due: "2026-12-19", priority: "normal", status: "todo", description: "",
    } as const;
    const save = (assignees: string[], previous?: { id: string; updated: string }) =>
      saveWorkspaceRecord(actor, "tasks", {
        ...input, assignees, id: previous?.id, updated: previous?.updated,
      });
    const created = (await save([...input.assignees])).tasks[0];
    assert.equal(await prisma.workspaceAssignmentMail.count(), 1);
    await Promise.all([deliverAssignments(), deliverAssignments()]);
    assert.equal(mail.length, 1);
    assert.deepEqual(mail[0].to, [alice]);
    assert.ok(mail[0].html.includes("&lt;report&gt; &amp;"));
    assert.ok(mail[0].html.includes("19/12/2026"));
    const unchanged = (await save([alice], created)).tasks[0];
    assert.equal(await prisma.workspaceAssignmentMail.count(), 0);
    await assert.rejects(save([bob], created), /Dữ liệu vừa thay đổi/);
    const added = (await save([alice, bob], unchanged)).tasks[0];
    retry = true;
    await deliverAssignments();
    assert.deepEqual(mail[1].to, [bob]);
    assert.equal(await prisma.workspaceAssignmentMail.count(), 1);
    retry = false;
    await prisma.workspaceAssignmentMail.updateMany({ data: { sendAt: new Date(0) } });
    await deliverAssignments();
    assert.equal(mail[1].key, mail[2].key);
    assert.ok(mail[2].key);
    assert.equal(await prisma.workspaceAssignmentMail.count(), 0);
    const removed = (await save([alice], added)).tasks[0];
    const reassigned = (await save([bob], removed)).tasks[0];
    await save([alice], reassigned);
    await deliverAssignments();
    assert.deepEqual(mail[3].to, [alice]);
    assert.equal(mail.length, 4);
    console.log("Permission persistence, assignment diffs, delivery, cancellation, retry and escaping passed.");
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
