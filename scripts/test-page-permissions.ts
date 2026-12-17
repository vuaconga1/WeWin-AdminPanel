import assert from "node:assert/strict";
import { canSee, effectivePages, firstPage, pageGroups, pageKey, tabsFor } from "../src/lib/page-access";

const roles = ["ADMIN", "OFFICE", "ACA", "MARKETING", "LEADER", "TEACHER", "TA", "ACCOUNTANT"];
const keys = pageGroups({ role: "ADMIN" }).flatMap(group => group.items.map(item => item.key));
assert.equal(keys.length, new Set(keys).size);
for (const role of roles) {
  const user = { role, pages: effectivePages({ role }) };
  const granted = { role, pages: effectivePages({ role, grantedPages: keys }) };
  assert.deepEqual(granted.pages, keys);
  assert.ok(pageGroups({ role }).every(group => group.items.every(item => item.available)));
  assert.equal(canSee(user, "workspace.tasks"), role === "ADMIN");
  assert.equal(canSee(user, "workspace.teams"), ["ADMIN", "OFFICE"].includes(role));
  if (role === "TEACHER" || role === "TA") {
    assert.deepEqual(tabsFor(user, "home"), ["placement", "working-schedule"]);
    assert.equal(canSee(user, "workspace"), false);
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
assert.deepEqual(tabsFor({ pages: effectivePages({ ...office, grantedPages: keys }) }, "zalo"), ["oa", "xvnt", "ntl"]);
assert.deepEqual(effectivePages({ role: "UNKNOWN", grantedPages: keys }), []);
assert.deepEqual(effectivePages({ role: "OFFICE", grantedPages: ["unknown", "accounts"], hiddenPages: keys }), []);
assert.equal(pageKey("/p/ielts/test-id"), "ielts.ielts");
assert.equal(pageKey("/p/ielts?tab=cambridge"), "ielts.cambridge");
assert.equal(pageKey("/admin/accounts/test/permissions"), "accounts");
assert.equal(firstPage({ role: "OFFICE", pages: [] }), "/");
console.log("Role defaults, all-page grants, explicit revocation, unknown keys and fallback routes passed.");
