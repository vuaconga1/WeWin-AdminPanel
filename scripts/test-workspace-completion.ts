// Run: node --conditions=react-server --import tsx scripts/test-workspace-completion.ts
import assert from "node:assert/strict";
import { prisma } from "../src/lib/db";
import { saveWorkspaceRecord, updateWorkspaceTaskStatus, getWorkspaceBoard } from "../src/lib/workspace/service";
import type { SessionUser } from "../src/lib/session";

async function main() {
  const task = {
    id: "task", createdById: "creator", teamId: "team", projectId: null, parentId: null,
    name: "Work", status: "todo" as "todo" | "doing" | "blocked" | "done", priority: "normal", dueTime: "17:00", notificationTeams: ["IT"],
    notificationEmails: ["watcher@wewin.edu.vn"],
    submittedAt: null as Date | null,
    completionNote: "",
    reviewNote: "",
    reviewedAt: null as Date | null,
    reviewedByEmail: null as string | null,
    approvedAt: null as Date | null,
    createdAt: new Date("2026-12-17T08:00:00+07:00"),
    startDate: new Date("2026-12-18"), dueDate: new Date("2026-12-18"), versionToken: "v1", updatedAt: new Date(),
    assignees: [{ email: "one@wewin.edu.vn" }, { email: "two@wewin.edu.vn" }], completions: [] as { completedAt: Date }[],
  };
  const user = (email: string, role = "OFFICE"): SessionUser => ({ id: email, email, username: email, fullName: email, role,
    pages: ["workspace.tasks", "workspace.my-tasks"], writes: ["workspace.tasks:update", "workspace.my-tasks:update"] });
  // Replace delegates in this process only; no database connection or email delivery.
  Object.assign(prisma.workspaceSetting, { upsert: async () => ({ workspaceAdminEmails: [], reportHour: 8, reportMinute: 0 }) });
  Object.assign(prisma.adminUser, {
    findMany: async () => ["one", "two", "watcher", "lead", "leader-role"].map(name => ({
      id: name,
      email: name + "@wewin.edu.vn",
      username: name,
      fullName: name,
      position: "",
      hrTeams: ["IT"],
      active: true,
    })),
  });
  Object.assign(prisma.workspaceTeam, { findMany: async () => [{ id: "team", name: "IT", leaderEmail: "lead@wewin.edu.vn", versionToken: "team-v1" }] });
  Object.assign(prisma.workspaceProject, { findMany: async () => [] });
  Object.assign(prisma.workspaceTask, { findMany: async () => [{ ...task }] });
  let events = 0;
  let race = false;
  const feedbackMails: Array<{ email: string; kind: string; note: string }> = [];
  Object.assign(prisma, { $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({
    workspaceTask: { updateMany: async ({ where, data }: { where: { versionToken: string }; data: object }) => {
      if (race || where.versionToken !== task.versionToken) return { count: 0 };
      Object.assign(task, data); return { count: 1 };
    } },
    workspaceTaskCompletion: { create: async ({ data }: { data: { completedAt: Date } }) => { events++; task.completions.push(data); } },
    adminUser: { findMany: async ({ where }: { where: { email: { in: string[] } } }) => where.email.in.map(email => ({ email })) },
    workspaceAssignmentMail: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async ({ data }: { data: Array<{ email: string; kind: string; note: string }> }) => { feedbackMails.push(...data); },
    },
  }) });

  const watcher = user("watcher@wewin.edu.vn");
  assert.equal((await getWorkspaceBoard(watcher)).tasks.length, 1, "department recipient can read task");
  await assert.rejects(updateWorkspaceTaskStatus(watcher, task.id, "done", task.versionToken), { code: "FORBIDDEN" });

  // Creator without ADMIN/LEADER role cannot edit task details or see canEdit=true.
  const creator = { ...user("one@wewin.edu.vn", "OFFICE"), id: "creator" };
  assert.equal((await getWorkspaceBoard(creator)).tasks[0].canEdit, false, "non-leader creator is read-only");
  assert.equal((await getWorkspaceBoard(user("leader-role@wewin.edu.vn", "LEADER"))).tasks[0].canEdit, true, "LEADER role can edit");
  assert.equal((await getWorkspaceBoard(user("lead@wewin.edu.vn", "OFFICE"))).tasks[0].canEdit, true, "team leader can edit");
  await assert.rejects(
    saveWorkspaceRecord(creator, "tasks", {
      id: task.id, updated: task.versionToken, name: "Hacked", description: "",
      teamId: "team", priority: "normal", assignees: ["one@wewin.edu.vn"],
      notificationTeams: ["IT"], start: "2026-12-18", due: "2026-12-18",
    }),
    { code: "FORBIDDEN" },
  );

  // Non-admin/non-leader assignee cannot edit operational status directly, only submit completion.
  await assert.rejects(
    updateWorkspaceTaskStatus(user("one@wewin.edu.vn", "OFFICE"), task.id, "doing", task.versionToken, { action: "set_status" }),
    { code: "FORBIDDEN" },
  );

  // Admin and leader (by LEADER role or team leaderEmail) can change operational status.
  await updateWorkspaceTaskStatus(user("leader-role@wewin.edu.vn", "LEADER"), task.id, "doing", task.versionToken, { action: "set_status" });
  assert.equal(task.status, "doing");
  await updateWorkspaceTaskStatus(user("lead@wewin.edu.vn", "OFFICE"), task.id, "blocked", task.versionToken, { action: "set_status" });
  assert.equal(task.status, "blocked");
  await updateWorkspaceTaskStatus(user("admin@wewin.edu.vn", "ADMIN"), task.id, "doing", task.versionToken, { action: "set_status" });
  assert.equal(task.status, "doing");

  // Concurrency guard
  race = true;
  await assert.rejects(updateWorkspaceTaskStatus(user("one@wewin.edu.vn"), task.id, "done", task.versionToken), { code: "STALE_VERSION" });
  assert.equal(events, 0);
  race = false;

  // Submit completion with deliverable note
  const oldVersion = task.versionToken;
  await updateWorkspaceTaskStatus(user("one@wewin.edu.vn"), task.id, "done", oldVersion, { action: "submit", note: "https://drive.example/file" });
  assert.ok(task.submittedAt);
  assert.equal(task.completionNote, "https://drive.example/file");
  assert.equal(task.status, "doing", "submission does not approve completion");
  assert.equal(events, 1);

  // Guard duplicate / non-admin actions during review
  await assert.rejects(updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "done", oldVersion), { code: "STALE_VERSION" });
  await assert.rejects(updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "done", task.versionToken), { code: "FORBIDDEN" });
  await assert.rejects(updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "doing", task.versionToken, { action: "return", note: "Nope" }), { code: "FORBIDDEN" });

  // Admin return requires reason
  await assert.rejects(updateWorkspaceTaskStatus(user("admin@wewin.edu.vn", "ADMIN"), task.id, "doing", task.versionToken, { action: "return", note: "" }), { code: "NOTE_REQUIRED" });
  await updateWorkspaceTaskStatus(user("admin@wewin.edu.vn", "ADMIN"), task.id, "blocked", task.versionToken, { action: "return", note: "Thiếu phụ lục 2" });
  assert.equal(task.submittedAt, null);
  assert.equal(task.status, "blocked");
  assert.equal(task.reviewNote, "Thiếu phụ lục 2");
  assert.equal(feedbackMails.filter(m => m.kind === "returned").length, 2, "both assignees get return notification");

  // Re-submit and approve
  await updateWorkspaceTaskStatus(user("two@wewin.edu.vn"), task.id, "done", task.versionToken, { action: "submit", note: "Đã bổ sung phụ lục 2" });
  const submittedAt = task.submittedAt;
  assert.equal(events, 2);
  await updateWorkspaceTaskStatus(user("admin@wewin.edu.vn", "ADMIN"), task.id, "done", task.versionToken, { action: "approve", note: "Đạt yêu cầu" });
  assert.equal(task.status, "done");
  assert.ok(task.approvedAt);
  assert.equal(task.submittedAt, submittedAt, "approval preserves submission time");
  assert.equal(task.reviewNote, "Đạt yêu cầu");
  assert.equal(events, 2, "approval does not create an extra completion request");
  assert.equal(feedbackMails.filter(m => m.kind === "approved").length, 2, "both assignees get approval notification");

  console.log("Workspace completion: status transitions, submit note, return rework, approve and feedback mail passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
