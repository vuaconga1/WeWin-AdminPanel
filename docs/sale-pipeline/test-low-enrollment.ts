import assert from "node:assert/strict";
import { test } from "node:test";
import { enrollmentSummary } from "../../src/server/low-enrollment";
import { canViewSalePipeline } from "../../src/lib/roles";

test("Only active regular classes under five; no profile or student fields", () => {
  const at = new Date();
  const rows = [0, 1, 4, 5, 6, 2, 1, 2].map((size, i) => ({
    code: "WW0000" + i, name: ["A","B","C","D","E","My tUtOr 9","F","TUTORIAL"][i],
    profileId: String(i).repeat(30), availability: i === 6 ? "unverified" : "active",
    teacher: "GV", schedule: "T3", roster: Array.from({length:size}, (_,j) => ({name:"Private",code:"HV"+j})),
  }));
  rows[2].roster.push({name:"Private", code:" hv0 "});
  for (const branch of ["NTL","XVNT"] as const) {
    const result = enrollmentSummary(branch, at, rows);
    assert.deepEqual(result.rows.map(r => r.size), [0,1,4]);
    assert.equal(result.unverified,1);
    assert.doesNotMatch(JSON.stringify(result), /Private|HV0|profileId|roster/);
    assert.equal(enrollmentSummary(branch,null,undefined).updatedAt,null);
  }
  for (const role of ["ADMIN","OFFICE","ACCOUNTANT","LEADER"]) assert.ok(canViewSalePipeline(role));
  for (const role of ["TEACHER","TA","ACA",""]) assert.ok(!canViewSalePipeline(role));
});
