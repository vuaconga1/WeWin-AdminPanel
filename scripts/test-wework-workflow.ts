import assert from "node:assert/strict";
import { derivedTaskState, addCadence, periodKey } from "../src/lib/wework/constants";
import { saveSpaceSchema, saveTaskSchema, firstZodMessage } from "../src/lib/wework/schemas";
import { canSee, effectivePages, tabsFor } from "../src/lib/page-access";

assert.equal(derivedTaskState({ status: "open", start: "2099-01-02", due: "2099-01-03" }, Date.parse("2099-01-01T00:00:00+07:00")), "todo");
assert.equal(derivedTaskState({ status: "open", start: "2020-01-01", due: "2020-01-02" }, Date.parse("2020-01-03T00:00:00+07:00")), "overdue");
assert.equal(derivedTaskState({ status: "review", start: "2020-01-01", due: "2099-01-02" }), "review");
assert.equal(derivedTaskState({ status: "done", start: "2020-01-01", due: "2020-01-02", submittedAt: "2020-01-03T00:00:00+07:00", completedAt: "2020-01-04T00:00:00+07:00" }), "done-late");

const week = addCadence(new Date("2026-01-01T00:00:00.000Z"), "week");
assert.equal(week.toISOString().slice(0, 10), "2026-01-08");
assert.equal(periodKey(new Date("2026-04-02T00:00:00.000Z"), "quarter"), "2026-Q2");

const space = saveSpaceSchema.safeParse({ kind: "project", name: "Khai giảng", start: "2026-12-01", due: "2026-12-31", members: [] });
assert.equal(space.success, true);
const badSpace = saveSpaceSchema.safeParse({ kind: "project", name: "Thiếu hạn", members: [] });
assert.equal(badSpace.success, false);

const task = saveTaskSchema.safeParse({
  spaceId: "clxxxxxxxx",
  listId: "clxxxxxxxx",
  name: "Soạn đề",
  assigneeEmails: ["a@wewin.local", "b@wewin.local"],
  due: "2026-12-24",
});
assert.equal(task.success, true);
const missing = saveTaskSchema.safeParse({ spaceId: "clxxxxxxxx", listId: "clxxxxxxxx", name: "Thiếu người" });
assert.equal(missing.success, false);
if (!missing.success) assert.match(firstZodMessage(missing.error), /người nhận/i);

for (const role of ["TEACHER", "TA", "OFFICE", "ADMIN"]) {
  const pages = effectivePages({ role });
  assert.equal(canSee({ pages }, "wework"), true, role);
  assert.ok(tabsFor({ pages }, "wework").includes("my-tasks"), role);
}
assert.equal(effectivePages({ role: "TEACHER" }).includes("wework.settings"), false);
assert.equal(effectivePages({ role: "ADMIN" }).includes("wework.settings"), true);

console.log("Wework status, validation and default page access passed.");
