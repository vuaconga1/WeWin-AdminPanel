import assert from "node:assert/strict";
import {
  isTaskDueToday,
  isTaskOnTime,
  isTaskOverdue,
  scheduledTaskStatus,
  taskDeadline,
  taskKanbanColumn,
  taskReportDepartments,
} from "../src/lib/workspace/constants";
import { saveTaskSchema, updateTaskStatusSchema } from "../src/lib/workspace/schemas";
import { buildWeeklyReportSummary } from "../src/lib/workspace/weekly-report";

const task = { status: "todo" as const, start: "2026-12-18", due: "2026-12-18", dueTime: "17:00" };
const at = (time: string) => new Date(time + "+07:00").getTime();

// Legacy schedule-derived checks retained
assert.equal(scheduledTaskStatus(task, at("2026-12-17T23:59:59")), "todo");
assert.equal(scheduledTaskStatus(task, at("2026-12-18T00:00:00")), "doing");
assert.equal(scheduledTaskStatus(task, at("2026-12-18T17:00:00")), "doing");
assert.equal(scheduledTaskStatus(task, at("2026-12-18T17:00:01")), "blocked");
assert.equal(scheduledTaskStatus({ ...task, dueTime: "" }, at("2026-12-18T23:59:59")), "doing");
assert.equal(scheduledTaskStatus({ ...task, dueTime: "" }, at("2026-12-19T00:00:00")), "blocked");
assert.equal(taskDeadline(task.due, ""), at("2026-12-18T23:59:59.999"));
assert.equal(scheduledTaskStatus({ ...task, submittedAt: "2026-12-18T16:59:00+07:00" }, at("2026-12-20T12:00:00")), "doing");
assert.equal(scheduledTaskStatus({ ...task, submittedAt: "2026-12-18T17:01:00+07:00" }, at("2026-12-20T12:00:00")), "blocked");
assert.equal(scheduledTaskStatus({ ...task, status: "done", submittedAt: "2026-12-18T16:59:00+07:00" }, at("2026-12-20T12:00:00")), "done");

// Upgraded workflow helpers
assert.equal(isTaskOverdue(task, at("2026-12-18T17:00:00")), false);
assert.equal(isTaskOverdue(task, at("2026-12-18T17:00:01")), true);
assert.equal(isTaskOverdue({ ...task, status: "done" }, at("2026-12-20T12:00:00")), false);
assert.equal(isTaskOverdue({ ...task, submittedAt: "2026-12-18T16:55:00+07:00" }, at("2026-12-20T12:00:00")), false);
assert.equal(isTaskOverdue({ ...task, submittedAt: "2026-12-18T17:05:00+07:00" }, at("2026-12-20T12:00:00")), true);
assert.equal(isTaskDueToday(task, "2026-12-18"), true);
assert.equal(isTaskDueToday({ ...task, submittedAt: "2026-12-18T16:00:00+07:00" }, "2026-12-18"), false);
assert.equal(isTaskDueToday({ ...task, status: "done" }, "2026-12-18"), false);
assert.equal(isTaskOnTime({ ...task, status: "done", submittedAt: "2026-12-18T16:59:00+07:00" }), true);
assert.equal(isTaskOnTime({ ...task, status: "done", submittedAt: "2026-12-18T17:01:00+07:00" }), false);
assert.equal(taskKanbanColumn({ status: "todo" }), "todo");
assert.equal(taskKanbanColumn({ status: "doing" }), "doing");
assert.equal(taskKanbanColumn({ status: "blocked" }), "blocked");
assert.equal(taskKanbanColumn({ status: "doing", submittedAt: "2026-12-18T16:00:00+07:00" }), "review");
assert.equal(taskKanbanColumn({ status: "done", submittedAt: "2026-12-18T16:00:00+07:00" }), "done");

// Schemas
const input = { name: "Task", priority: "normal", assignees: [], notificationTeams: ["IT"], start: task.start, due: task.due };
assert.equal(saveTaskSchema.safeParse({ ...input, assignees: ["staff@wewin.edu.vn"] }).success, true);
assert.equal(saveTaskSchema.safeParse({ ...input, assignees: [], notificationTeams: ["IT"] }).success, true);
assert.equal(saveTaskSchema.safeParse({ ...input, notificationTeams: [] }).success, false);
assert.equal(saveTaskSchema.safeParse({ ...input, dueTime: "24:00" }).success, false);
assert.equal(saveTaskSchema.safeParse({ ...input, due: "2026-12-17" }).success, false);
assert.equal(updateTaskStatusSchema.safeParse({ status: "blocked", updated: "v1", action: "set_status" }).success, true);
assert.equal(updateTaskStatusSchema.safeParse({ status: "doing", updated: "v1", action: "return", note: "Cần sửa số liệu" }).success, true);

// Multi-department reporting checks
assert.deepEqual(
  taskReportDepartments({ teamId: "t1", notificationTeams: ["Marketing", "IT", "it"] }, [{ id: "t1", name: "Chung" }]),
  ["Marketing", "IT"],
);
assert.deepEqual(
  taskReportDepartments({ teamId: "t1", notificationTeams: [] }, [{ id: "t1", name: "TEST IT" }]),
  ["TEST IT"],
);

// Weekly report summary aggregation (including cross-department task counted in each selected department)
const summary = buildWeeklyReportSummary({
  today: "2026-12-25",
  now: at("2026-12-25T08:30:00"),
  teams: [{ id: "t1", name: "IT" }],
  people: [{ email: "an@wewin.edu.vn", fullName: "Nguyễn An" }],
  tasks: [
    { id: "1", name: "Open late", teamId: "t1", notificationTeams: ["IT", "Marketing"], status: "doing", due: "2026-12-20", dueTime: null, submittedAt: null, approvedAt: null, completedAt: null, assignees: ["an@wewin.edu.vn"] },
    { id: "2", name: "In review", teamId: "t1", status: "doing", due: "2026-12-26", dueTime: "17:00", submittedAt: "2026-12-25T08:00:00+07:00", approvedAt: null, completedAt: null, assignees: ["an@wewin.edu.vn"] },
    { id: "3", name: "Done on time", teamId: "t1", status: "done", due: "2026-12-22", dueTime: "18:00", submittedAt: "2026-12-22T17:00:00+07:00", approvedAt: "2026-12-22T18:00:00+07:00", completedAt: null, assignees: ["an@wewin.edu.vn"] },
  ],
});
assert.equal(summary.totalOpen, 2);
assert.equal(summary.reviewCount, 1);
assert.equal(summary.overdueCount, 1);
assert.equal(summary.completedLast7Days, 1);
assert.equal(summary.onTimeRate, 100);
assert.equal(summary.overdueTasks[0].assignees, "Nguyễn An");
assert.equal(summary.overdueTasks[0].teamName, "IT, Marketing");
assert.equal(summary.teamStats.find((t) => t.teamName === "IT")?.overdue, 1);
assert.equal(summary.teamStats.find((t) => t.teamName === "Marketing")?.overdue, 1);

console.log("Workspace task workflow: all checks passed.");
