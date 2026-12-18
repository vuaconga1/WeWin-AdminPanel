// Run: node --conditions=react-server --import tsx scripts/test-workspace-completion.ts
import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import { updateWorkspaceTaskStatus, getWorkspaceBoard } from "../src/lib/workspace/service";
import type { SessionUser } from "../src/lib/session";

async function main() {
  const task = { id: "task", createdById: "creator", teamId: "team", projectId: null, parentId: null,
    name: "Work", status: "todo", priority: "normal", dueTime: "17:00", notificationTeams: ["IT"],
    notificationEmails: ["watcher@wewin.edu.vn"], submittedAt: null as Date | null,
    startDate: new Date("2026-12-18"), dueDate: new Date("2026-12-18"), versionToken: "v1", updatedAt: new Date(),
    assignees: [{ email: "one@wewin.edu.vn" }, { email: "two@wewin.edu.vn" }], completions: [] as { completedAt: Date }[],
  };
  const user = (email: string, role = "OFFICE"): SessionUser => ({ id: email, email, username: email, fullName: email, role,
    pages: ["workspace.tasks", "workspace.my-tasks"], writes: ["workspace.tasks:update", "workspace.my-tasks:update"] });
  // Replace delegates in this process only; no database connection or email delivery.
  Object.assign(prisma.workspaceSetting, { upsert: async () => ({ workspaceAdminEmails: [], reportHour: 8, reportMinute: 0 }) });
  Object.assign(prisma.hrStaff, { findMany: async () => ["one", "two", "watcher"].map(name => ({ id: name, email: name + "@wewin.edu.vn", fullName: name, position: "", hrTeams: ["IT"], active: true })),
    upsert: async () => ({}), updateMany: async () => ({ count: 1 }) });
  Object.assign(prisma.workspaceTeam, { findMany: async () => [{ id: "team", name: "IT", leaderEmail: "lead@wewin.edu.vn", versionToken: "team-v1" }] });
  Object.assign(prisma.workspaceProject, { findMany: async () => [] });
  Object.assign(prisma.workspaceTask, { findMany: async () => [{ ...task }] });
  let events = 0;
  let race = false;
  Object.assign(prisma, { $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({
    workspaceTask: { updateMany: async ({ where, data }: { where: { versionToken: string }; data: object }) => {
      if (race || where.versionToken !== task.versionToken) return { count: 0 };
      Object.assign(task, data); return { count: 1 };
    } },
    workspaceTaskCompletion: { create: async ({ data }: { data: { completedAt: Date } }) => { events++; task.completions.push(data); } },
  }) });

  const watcher = user("watcher@wewin.edu.vn");
  assert.equal((await getWorkspaceBoard(watcher)).tasks.length, 1, "department recipient can read task");
  await assert.rejects(updateWorkspaceTaskStatus(watcher, task.id, "done", task.versionToken), { code: "FORBIDDEN" });
  await assert.rejects(updateWorkspaceTaskStatus(user("one@wewin.edu.vn"), task.id, "doing", task.versionToken), { code: "INVALID_INPUT" });
  race = true;
  await assert.rejects(updateWorkspaceTaskStatus(user("one@wewin.edu.vn"), task.id, "done", task.versionToken), { code: "STALE_VERSION" });
  assert.equal(events, 0);
  race = false;
  const oldVersion = task.versionToken;
  await updateWorkspaceTaskStatus(user("one@wewin.edu.vn"), task.id, "done", oldVersion);
  assert.ok(task.submittedAt);
  assert.equal(task.status, "todo", "submission does not approve completion");
  assert.equal(events, 1);
  const submittedAt = task.submittedAt;
  await assert.rejects(updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "done", oldVersion), { code: "STALE_VERSION" });
  await assert.rejects(updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "done", task.versionToken), { code: "FORBIDDEN" });
  await updateWorkspaceTaskStatus(user("admin@wewin.edu.vn", "ADMIN"), task.id, "done", task.versionToken);
  assert.equal(task.status, "done");
  assert.equal(task.submittedAt, submittedAt, "approval preserves submission time");
  assert.equal(events, 1, "approval does not create a second email event");
  console.log("Workspace completion: recipients, assignee scope, admin approval and concurrent writes passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
