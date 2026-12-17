import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { createHmac, createHash } from "node:crypto";
import {
  grantsFor,
  fieldError,
  fraction,
  review,
  scheduleTime,
  type Board,
  type Staff,
} from "../../src/lib/class-web";
import { canOpen } from "../../src/server/class-web/access";
import { authenticate } from "../../src/server/class-web/connector";

const staff: Staff = [
  { role: "GV1", name: "TRẦN AN" },
  { role: "TA", name: "Trần   An" },
];
const person = { id: "a", fullName: "Trần An".normalize("NFD"), role: "TA" };
const board: Board = {
  members: ["HV1"],
  excluded: ["HV2"],
  attendance: ["Đúng giờ", "Vắng"],
  tests: [{ id: "t", label: "Test", skills: ["L", "R", "W", "S"] }],
  feedback: Array(7).fill("Tiêu chí"),
  values: { "T:t:0:HV1": "4,5/9", "D:2026-12-16:att:HV1": "Vắng", "D:2026-12-16:lesson:0": "Ôn tập" },
  cycle: "a",
  dailyRequired: false,
  zalo: true,
};
test("same identity across campuses and roles; ambiguity denied unless scoped by admin", () => {
  const id = "NTL-WW00001",
    roles = grantsFor(staff, id, [person], []);
  assert.deepEqual(roles.a, ["GV1", "TA"]);
  const users = [person, { ...person, id: "b" }],
    dup = grantsFor(staff, id, users, []);
  assert.equal(Object.keys(dup).length, 0);
  const links = [{ name: "TRẦN AN", userId: "b", scope: id }];
  assert.deepEqual(grantsFor(staff, id, users, links).b, ["GV1", "TA"]);
  assert.equal(Object.keys(grantsFor(staff, "XVNT-WW00002", users, links)).length, 0);
  assert.equal(Object.keys(grantsFor(staff, id, [{ ...person, fullName: "Tran An" }], [])).length, 0);
  const c = { staff, grants: roles, active: true, observedAt: new Date() };
  for (const role of ["TA", "TEACHER", "ADMIN", "ACA"]) assert.ok(canOpen(c, { ...person, role }));
  for (const role of ["LEADER", "OFFICE", "ACCOUNTANT", "MARKETING"])
    assert.ok(!canOpen(c, { ...person, role }));
  assert.ok(!canOpen(c, { ...person, id: "other" }));
  assert.ok(!canOpen({ ...c, active: false }, person));
  assert.ok(!canOpen({ ...c, observedAt: new Date(0) }, person));
  assert.ok(!canOpen({ ...c, staff: [] }, person));
});
test("per-field limits, deadlines and no implicit zero or AI", () => {
  for (const v of ["0/5", "4,5/9", "4.5/9", "9/10"]) assert.ok(fraction(v));
  for (const v of ["", "11/10", "-1/3", "1/0", "1/2/26"]) assert.ok(!fraction(v));
  const unit = "D:2026-12-16",
    t = Date.parse("2026-12-17T15:59:59Z"),
    roster = [
      { name: "HV", code: "HV1" },
      { name: "HV", code: "HV2" },
    ];
  assert.ok(fieldError(board, unit, unit + ":att:HV1", "Vắng", false, t));
  assert.equal(fieldError(board, unit, unit + ":daily:HV1", "8", false, t), "");
  assert.ok(fieldError(board, unit, unit + ":daily:HV1", "8", false, t + 1000));
  assert.ok(fieldError(board, unit, unit + ":daily:HV1", "=X", true, t));
  assert.ok(fieldError(board, unit, unit + ":daily:HV2", "8", true, t));
  assert.deepEqual(review(board, unit, roster, false, t).included, ["HV1"]);
  assert.deepEqual(review(board, unit, roster, false, t).skipped, ["HV2"]);
  assert.equal(review(board, "T:t", roster, false).problems.length, 1);
  assert.equal(
    review(
      { ...board, values: { ...board.values, "F:H:HV1": "H", "F:I:HV1": "I" } },
      "T:t",
      roster,
      false,
    ).problems.length,
    0,
  );
  assert.equal(scheduleTime("T4 17:30 - 19:00; T6 17:30", "2026-12-16"), "17:30");
  assert.equal(scheduleTime("Chưa có lịch", "2026-12-16"), "");
});
test("HMAC binds branch, action, nonce and exact body", () => {
  const at = String(Math.floor(Date.now() / 1000)),
    nonce = "a".repeat(30),
    secret = "test".repeat(12);
  process.env.CLASS_WEB_SECRET_NTL = secret;
  const signature = createHmac("sha256", secret)
    .update(["NTL", "claim", at, nonce, "{}"].join("\n"))
    .digest("hex");
  const req = new Request("http://localhost", {
    headers: {
      "X-Class-Branch": "NTL",
      "X-Class-Time": at,
      "X-Class-Nonce": nonce,
      "X-Class-Signature": signature,
    },
  });
  assert.equal(authenticate(req, "claim", "{}").nonce, nonce);
  assert.throws(() => authenticate(req, "sync", "{}"));
  assert.throws(() => authenticate(req, "claim", "{ }"));
});
const base = new URL(".", import.meta.url);
const source = readdirSync(base)
  .filter((f) => f.endsWith(".gs"))
  .map((f) => readFileSync(new URL(f, base), "utf8"))
  .join("\n");
test("assignment sync excludes archived and inaccessible files even with stale master", () => {
  const cx = vm.createContext({
    DriveApp: {
      getFileById: (id: string) => {
        if (id === "missing") throw Error("no access");
        let available = true;
        return {
          isTrashed: () => false,
          getParents: () => ({
            hasNext: () => available,
            next: () => {
              available = false;
              return {
                getId: () => id,
                isTrashed: () => false,
                getParents: () => ({ hasNext: () => false }),
              };
            },
          }),
        };
      },
    },
  });
  vm.runInContext(source, cx);
  const cfg = { list: (key: string) => [key.startsWith("ACTIVE") ? "live" : "archive"] };
  const list = ["live", "archive", "missing"].map((profileId) => ({ profileId, code: "WW1", staff }));
  const rows = cx.cwActiveDirectory_(cfg, list);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].profileId, "live");
});
test("Daily correction clears only an unchanged, unique existing day for the correct student", () => {
  const cx = vm.createContext({});
  vm.runInContext(source, cx);
  const day = "16/12/2026";
  let headers = ["", ""], value = "8", id = "HV1";
  const daily = {
    getMaxColumns: () => 4,
    getRange: (row: number | string, column: number) => {
      if (row === "A2") return { getDisplayValue: () => id };
      if (row === 1) return { getValues: () => [headers] };
      assert.equal(column, 4);
      return {
        canEdit: () => true,
        getFormula: () => "",
        getDisplayValue: () => value,
        setValue: (v: string) => { value = v; },
      };
    },
  };
  const clear = () => cx.cwStudentDaily_(daily, day, { studentId: "HV1", dailyRaw: "", clearDaily: "8" });
  clear();
  assert.equal(value, "8");
  headers = [day, day];
  assert.throws(clear);
  headers = ["", day];
  id = "HV2";
  assert.throws(clear);
  id = "HV1";
  value = "9";
  assert.throws(clear);
  value = "8";
  clear();
  assert.equal(value, "");
  clear();
});
test("daily cells: exact day, moved column and changed student are checked before writing", () => {
  const cx = vm.createContext({});
  vm.runInContext(source, cx);
  const unit = "D:2026-12-16",
    key = unit + ":daily:HV1";
  let saved = "",
    learner = "HV1",
    day = "16/12/2026";
  const cell = {
    canEdit: () => true,
    getFormula: () => "",
    getDisplayValue: () => saved,
    setValue: (x: string) => {
      saved = x;
    },
  };
  const sheet = {
    getRange: (row: number, col: number) => {
      if (col === 1) return { getDisplayValue: () => learner };
      assert.equal(col, 7);
      return row === 2 ? { getValue: () => day } : cell;
    },
  };
  const state = {
    board,
    tabs: {
      daily: { sheet, header: 2, index: new Map([["HV1", 6]]), dates: new Map([["2026-12-16", 7]]) },
    },
  };
  const op = {
    payload: { cycle: "a" },
    patches: { [key]: { unit, cycle: "a", base: "", value: "7.5" } },
  };
  cx.cwWrite_({}, state, op);
  assert.equal(saved, "'7.5");
  saved = "";
  day = "17/12/2026";
  assert.throws(() => cx.cwWrite_({}, state, op));
  day = "16/12/2026";
  learner = "HV2";
  assert.throws(() => cx.cwWrite_({}, state, op));
  assert.equal(saved, "");
});
test("Connector dry simulation: mismatch, moved row, read-only slot, stale cycle, no duplicate queue", () => {
  const cx = vm.createContext({
    Utilities: {
      DigestAlgorithm: { MD5: "md5" },
      Charset: { UTF_8: "utf8" },
      computeDigest: (_: unknown, s: string) => createHash("md5").update(s).digest().toJSON().data,
    },
    SpreadsheetApp: { flush() {} },
  });
  vm.runInContext(source, cx);
  assert.ok(!cx.cwEnrolled_("Bảo lưu từ 01/12/2026 đến 20/12/2026", "01/12/2026", "2026-12-16"));
  assert.ok(!cx.cwEnrolled_("", "22/12/2026", "2026-12-16"));
  let written = "",
    code = "HV1",
    formula = "";
  const cell = {
    canEdit: () => true,
    getDisplayValue: () => written,
    getFormula: () => formula,
    setValue: (s: string) => {
      written = s;
    },
  };
  const state = {
    board,
    tests: [{ id: "t", col: 3, skills: ["L"] }],
    mini: {
      index: new Map([["HV1", 4]]),
      sheet: {
        getRange: (_: number, col: number) => (col === 1 ? { getDisplayValue: () => code } : cell),
      },
    },
  };
  const job = {
    payload: { cycle: "a" },
    patches: { "T:t:0:HV1": { base: "4,5/9", value: "9/10", cycle: "a" } },
  };
  assert.throws(() => cx.cwWrite_({}, state, job));
  written = "4,5/9";
  code = "HV2";
  assert.throws(() => cx.cwWrite_({}, state, job));
  code = "HV1";
  formula = "=A3";
  assert.throws(() => cx.cwWrite_({}, state, job));
  formula = "";
  job.payload.cycle = "b";
  assert.throws(() => cx.cwWrite_({}, state, job));
  job.payload.cycle = "a";
  cx.cwWrite_({}, state, job);
  assert.equal(written, "'9/10");
  assert.equal(cx.cwQueueOne_({ known: "SENT", hash: "seen" }).state, "SENT");
  assert.equal(cx.cwQueueOne_({ skip: "No contact" }).state, "SKIPPED");
  assert.equal(cx.WW_buildFinalReadingWritingScore_("4,5/9", "", "SMALL"), "4,5/9");
});

test("publication blocks both parents until Portal and attendance succeed; resumes once", () => {
  const cx = vm.createContext({
    Utilities: {
      DigestAlgorithm: { MD5: "md5" },
      Charset: { UTF_8: "utf8" },
      computeDigest: (_: unknown, s: string) => createHash("md5").update(s).digest().toJSON().data,
    },
    SpreadsheetApp: { openById: () => ({}), flush() {} },
  });
  vm.runInContext(source, cx);
  cx.cwDay_ = () => "2026-12-16";
  const log: string[] = [],
    id = "HV1",
    d = "D:2026-12-16",
    profile = "test-file";
  const state = { board, tests: [], policy: {} };
  const c = {
    code: "WW00001",
    name: "STARTERS A",
    profileId: profile,
    students: new Map([
      [id, { id, name: "Demo", active: true, file: "test", start: "2026-01-01", note: "" }],
    ]),
  };
  const cfg = { get: () => "", branch: "NTL" };
  const pub = {
    id: "pub",
    createdAt: "2026-12-16T12:00:00Z",
    snapshot: {
      unit: d,
      cycle: "a",
      values: { [d + ":lesson:0"]: "Ôn tập", [d + ":att:HV1"]: "Vắng" },
      roster: [{ name: "Demo", code: id }],
      summary: { zalo: true, included: [id] },
    },
  };
  const job = {
    publication: pub,
    deliveries: [] as { channel: string; recipient: string; state: string }[],
  };
  cx.PROFILE_SEND_load_ = () => ({});
  cx.PROFILE_SEND_check_ = () => ({
    allowed: true,
    classCode: c.code,
    branchCode: "WeWIN01",
    profileFileId: c.profileId,
    reason: "VERIFIED",
  });
  cx.cwValidate_ = () => ({ c });
  const headers = [
    "Mã HV",
    "Tên học viên",
    "Tên phụ huynh",
    "SĐT phụ huynh",
    "Zalo UID",
    "Bật gửi Zalo",
    "Link portal",
    "Tên lớp",
    "Ghi chú",
    "Tên phụ huynh 2",
    "SĐT phụ huynh 2",
    "Zalo UID 2",
    "Bật gửi Zalo 2",
  ];
  const contacts = [
    headers,
    ["HV1", "Demo", "P1", "0900000000", "", "TRUE", "", "", "", "P2", "0900000001", "", "TRUE"],
  ];
  const top = [
    "Ngày học",
    "Tên lớp",
    "Mã HV",
    "Tên học viên",
    "Tên phụ huynh",
    "SĐT phụ huynh",
    "Zalo UID",
    "Bật gửi Zalo",
    "Link portal",
    "Trạng thái",
    "Có báo bài",
    "Có BTVN",
    "Nội dung buổi học",
    "Bài tập về nhà",
    "Nhận xét chung",
    "Nội dung Zalo preview",
    "Thời gian đủ dữ liệu",
    "Thời gian gửi",
    "Message ID",
    "Lỗi",
    "Hash nội dung",
    "Người nhận",
    "Mã lớp",
    "Chi nhánh",
    "File lớp",
  ];
  cx.cwSheet_ = (_: unknown, name: string) => ({
    getSheetId: () => name,
    getLastRow: () => 1,
    getDataRange: () => ({ getDisplayValues: () => contacts.slice() }),
    getRange: () => ({ getDisplayValues: () => [top] }),
    appendRow: (r: string[]) => {
      log.push(name + ":" + r[21] + ":" + r[2]);
    },
  });
  cx.cwEvidence_ = () => new Map();
  cx.cwStudent_ = () => {
    log.push("student");
  };
  cx.cwAttendance_ = () => {
    log.push("attendance");
  };
  cx.cwPortal_ = () => {
    log.push("portal");
    throw Error("unavailable");
  };
  const first = { deliveries: [] as typeof job.deliveries };
  cx.cwPublish_(cfg, c, {}, state, job, first, Date.now());
  assert.deepEqual(log, ["student", "portal"]);
  job.deliveries = first.deliveries;
  log.length = 0;
  cx.cwPortal_ = () => {
    log.push("portal");
  };
  cx.cwAttendance_ = () => {
    log.push("attendance");
    throw Error("key mismatch");
  };
  const second = { deliveries: [] as typeof job.deliveries };
  cx.cwPublish_(cfg, c, {}, state, job, second, Date.now());
  assert.deepEqual(log, ["portal", "attendance"]);
  job.deliveries = [...first.deliveries.filter((d) => d.state === "DONE"), ...second.deliveries];
  log.length = 0;
  cx.cwAttendance_ = () => {
    log.push("attendance");
  };
  const third = { deliveries: [] as typeof job.deliveries };
  cx.cwPublish_(cfg, c, {}, state, job, third, Date.now());
  assert.deepEqual(log, [
    "attendance",
    "DAILY_QUEUE:'PH1:'HV1",
    "STARTERS A:'PH1:'HV1",
    "DAILY_QUEUE:'PH2:'HV1",
    "STARTERS A:'PH2:'HV1",
  ]);
  job.deliveries = [...job.deliveries.filter((d) => d.state === "DONE"), ...third.deliveries];
  log.length = 0;
  cx.cwPublish_(cfg, c, {}, state, job, {}, Date.now());
  assert.deepEqual(log, []);
  c.students.get(id)!.active = false;
  assert.throws(() => cx.cwPublish_(cfg, c, {}, state, job, {}, Date.now()));
});

test("Mini/Mock uses manual feedback, supports partial scores and flags small-class ambiguity", () => {
  const cx = vm.createContext({});
  vm.runInContext(source, cx);
  const f = {
    unit: "T:t",
    values: { ...board.values, "F:H:HV1": "Cần luyện", "F:I:HV1": "Tiến bộ" } as Record<string, string>,
  };
  const run = () =>
    cx.cwTestRecord_(
      { policy: {} },
      { getSheetByName: () => null },
      { name: "STARTERS 1", profileId: "x" },
      { id: "t", skills: ["L", "R", "W", "S"], label: "Bài 1", index: 1, key: "k" },
      { code: "HV1", name: "Demo" },
      { studentId: "HV1" },
      f,
    );
  assert.equal(run().mocktest.average, 5);
  assert.match(run().reportText, /Tiến bộ/);
  f.values["T:t:1:HV1"] = "2/3";
  f.values["T:t:2:HV1"] = "2/3";
  assert.throws(run);
});
