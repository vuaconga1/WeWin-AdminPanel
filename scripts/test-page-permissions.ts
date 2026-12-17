import assert from "node:assert/strict";
import { canSee, effectivePages, firstPage, pageGroups, pageKey, tabsFor } from "../src/lib/page-access";

const roles = ["ADMIN", "OFFICE", "ACA", "MARKETING", "LEADER", "TEACHER", "TA", "ACCOUNTANT"];
const keys = pageGroups({ role: "ADMIN" }).flatMap(group => group.items.map(item => item.key));
assert.equal(keys.length, new Set(keys).size);
for (const role of roles) {
  const user = { role, pages: effectivePages({ role }) };
  const granted = { role, pages: effectivePages({ role, grantedPages: keys }) };
  assert.equal(canSee(granted, "accounts"), role === "ADMIN");
  assert.equal(canSee(granted, "logs"), role === "ADMIN");
  assert.equal(canSee(granted, "home.sale-pipeline"), ["ADMIN", "OFFICE", "LEADER", "ACCOUNTANT"].includes(role));
  assert.equal(canSee(granted, "zalo.ntl"), role === "ADMIN");
  assert.equal(canSee(user, "workspace.tasks"), role === "ADMIN");
  assert.equal(canSee(user, "workspace.teams"), ["ADMIN", "OFFICE"].includes(role));
  if (role === "TEACHER" || role === "TA") {
    assert.deepEqual(granted.pages, user.pages);
    assert.deepEqual(tabsFor(user, "home"), ["placement", "working-schedule"]);
    assert.equal(canSee(granted, "workspace"), false);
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
assert.deepEqual(tabsFor({ pages: effectivePages({ ...office, grantedPages: keys }) }, "zalo"), ["oa", "ntl"]);
assert.equal(pageKey("/p/ielts/test-id"), "ielts.ielts");
assert.equal(pageKey("/p/ielts?tab=cambridge"), "ielts.cambridge");
assert.equal(pageKey("/admin/accounts/test/permissions"), "accounts");
assert.equal(firstPage({ role: "OFFICE", pages: [] }), "/");
console.log("Page defaults, extra grants, hard role/campus restrictions and fallback routes passed.");
