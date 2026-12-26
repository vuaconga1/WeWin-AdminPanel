import assert from "node:assert/strict";
import { canSee, canWrite, effectiveAccess, effectivePages, firstPage, pageGroups, pageKey, tabsFor } from "../src/lib/page-access";

const roles = ["ADMIN", "OFFICE", "ACA", "MARKETING", "LEADER", "TEACHER", "TA", "ACCOUNTANT"];
const keys = pageGroups({ role: "ADMIN" }).flatMap(group => group.items.map(item => item.key));
assert.equal(keys.length, new Set(keys).size);
for (const role of roles) {
  const user = { role, pages: effectivePages({ role }) };
  const granted = { role, pages: effectivePages({ role, grantedPages: keys }) };
  assert.deepEqual(granted.pages, keys);
  assert.ok(pageGroups({ role }).every(group => group.items.every(item => item.available)));
  for (const page of ["workspace.projects", "workspace.tasks"]) {
    assert.ok(canWrite(effectiveAccess({ role }), page, "create"), role + " " + page);
    assert.ok(!canWrite(effectiveAccess({ role, hiddenPages: [page + ":create"] }), page, "create"));
    assert.ok(!canWrite(effectiveAccess({ role, hiddenPages: [page] }), page, "create"));
  }
  assert.equal(canSee(user, "workspace.teams"), ["ADMIN", "OFFICE"].includes(role));
  if (role === "TEACHER" || role === "TA") {
    assert.deepEqual(tabsFor(user, "home"), ["placement", "working-schedule"]);
    assert.deepEqual(tabsFor(user, "workspace"), ["projects", "tasks"]);
    assert.deepEqual(tabsFor(user, "wework"), ["my-tasks", "spaces", "reports"]);
  }
  if (role === "ACCOUNTANT") assert.deepEqual(tabsFor(user, "home"), ["sale-pipeline"]);
  for (const key of granted.pages) {
    const restricted = { role, pages: effectivePages({ role, grantedPages: keys, hiddenPages: keys.filter(k => k !== key) }) };
    assert.deepEqual(restricted.pages, [key]);
    assert.ok(canSee(restricted, pageKey(firstPage(restricted))), role + " " + key);
  }
}
const office = { role: "OFFICE", campus: "NTL" };
assert.equal(effectivePages(office).includes("academic"), false);
assert.equal(effectivePages({ ...office, workspaceAdmin: true }).includes("workspace.tasks"), true);
assert.deepEqual(tabsFor({ pages: effectivePages({ ...office, grantedPages: keys }) }, "zalo"), ["oa", "xvnt", "ntl", "personal", "messenger", "history"]);
assert.deepEqual(effectivePages({ role: "UNKNOWN", grantedPages: keys }), []);
assert.deepEqual(effectivePages({ role: "OFFICE", grantedPages: ["unknown", "accounts"], hiddenPages: keys }), []);
assert.equal(pageKey("/p/ielts/test-id"), "ielts.ielts");
assert.equal(pageKey("/p/ielts?tab=cambridge"), "ielts.cambridge");
assert.equal(pageKey("/admin/accounts/test/permissions"), "accounts");
assert.equal(firstPage({ role: "OFFICE", pages: [] }), "/");
const admin = effectiveAccess({ role: "ADMIN" });
assert.ok(canWrite(admin, "accounts", "update"));
assert.ok(canWrite(admin, "tickets.features", "delete"));
assert.ok(!canWrite(admin, "logs", "create"));
assert.ok(!canWrite(admin, "tickets.bugs", "delete"));
assert.ok(!canWrite(admin, "workspace", "update"));
const limited = effectiveAccess({
  role: "ADMIN", hiddenPages: ["accounts:update", "tickets.features", "zalo.ntl:create"],
});
assert.ok(canSee(limited, "accounts"));
assert.ok(canWrite(limited, "accounts", "create"));
assert.ok(!canWrite(limited, "accounts", "update"));
assert.ok(!canWrite(limited, "tickets.features", "create"));
assert.ok(!canWrite(limited, "zalo.ntl", "create"));
assert.ok(canWrite(limited, "zalo.xvnt", "create"));
assert.deepEqual(tabsFor(limited, "zalo"), ["oa", "xvnt", "ntl", "personal", "messenger", "history"]);
for (const role of roles.slice(1)) {
  const permissions = effectiveAccess({ role, grantedPages: keys });
  assert.ok(canSee(permissions, "accounts"));
  assert.ok(!canWrite(permissions, "accounts", "update"));
  assert.ok(!canWrite(permissions, "tickets.features", "create"));
  assert.ok(canWrite(permissions, "tickets.bugs", "create"));
  assert.ok(!canWrite(permissions, "tickets.bugs", "update"));
}
console.log("Page actions, role limits, hidden pages and per-campus restrictions passed.");
console.log("Role defaults, all-page grants, explicit revocation, unknown keys and fallback routes passed.");
