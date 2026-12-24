import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { createHmac, createHash } from "node:crypto";
import {
  describeCellKey,
  grantsFor,
  fieldError,
  fraction,
  parseClipboardGrid,
  review,
  scheduleTime,
  type Board,
  type Staff,
} from "../../src/lib/class-web";
import { actor, canOpen } from "../../src/server/class-web/access";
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
// Optional local smoke run with the actual WeWINLIB text; no Drive / mail / network bindings.
const legacy = process.env.CLASS_WEB_TEST_LIBRARY
  ? readFileSync(process.env.CLASS_WEB_TEST_LIBRARY, "utf8")
  : `
    const WW_safeText_ = cwText_;
    function AIFB_buildParentTestReport_(x) {return x.overview}
    function AIFB_formatProfileReadingWriting_(r,w) {return r + w}
    function WW_buildDailyZaloPreview_(x) {return x.studentName}
    function WW_isSendEnabled_(x) {return x === 'TRUE'}
    function WW_makeDailyHash_(x) {return cwHash_(x)}
    function AIFB_buildPortalMinitestRecord_(ss, student, id, url, entry, reportText) {
      return {reportText, mocktest:{average:AIFB_parseStrictMinitestScore_(entry.scores[0]).value}};
    }
  `;
const bridge = readFileSync(new URL("library/WeWINClassWeb.gs", base), "utf8");
const source = readdirSync(base)
  .filter((f) => f.endsWith(".gs"))
  .map((f) => readFileSync(new URL(f, base), "utf8"))
  .join("\n") + `
  var Session = {getEffectiveUser:()=>({getEmail:()=>"it@wewin.edu.vn"})};
  var WeWINLIB = (function(){
    ${legacy}
    ${bridge}
    return {WW_classWebStatus, WW_classWebTestRecord, WW_classWebMessage, WW_classWebPortal,
      WW_classWebPolicy:()=>({name:"STARTERS A",dailyZalo:true})};
  })();`;

test("both staff columns work, old TA remains valid, roles are deduplicated per person", () => {
  const cx = vm.createContext({});
  vm.runInContext(source, cx);
  const cols = cx.cwStaffColumns_({GV1:3,GV2:4,TA:[5,6]});
  const row = ["WW00001","Demo","Trần An","Bình","TRẦN AN","Trần  An; Lê Thư"];
  const staff = JSON.parse(JSON.stringify(cx.cwStaff_(cols,row)));
  assert.deepEqual(staff.map((s: {role: string})=>s.role), ["GV1","GV2","TA","TA"]);
  assert.deepEqual(grantsFor(staff,"NTL-WW00001",[person,{id:"b",fullName:"Lê Thư"}],[]).b,["TA"]);
  assert.equal(cx.cwStaff_(cx.cwStaffColumns_({TA:5}),row).length,1);
  for (const bad of [{TA:[]},{GV1:[3]},{TA:[5,5]},{TA:[5,31]},{GV1:3,TA:[3,6]},{TA2:6}])
    assert.throws(()=>cx.cwStaffColumns_(bad));
});
test("one-step READ_ONLY validates both campuses before sync, installs only once, never claims", () => {
  for (const [branch,code] of [["NTL","WW00296"],["XVNT","WW00215"]]) {
    const triggers: string[] = [];
    const calls: string[] = [];
    const cx = vm.createContext({
      LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
      SpreadsheetApp:{openById:()=>({getName:()=>"Example__CLASS__"+code})},
      PropertiesService:{getScriptProperties:()=>({setProperties(){}})},
      ScriptApp:{
        getProjectTriggers:()=>triggers.map((name)=>({getHandlerFunction:()=>name})),
        newTrigger:(name:string)=>({timeBased:()=>({everyMinutes:(n:number)=>({create(){
          assert.equal(n,1);
          triggers.push(name);
        }})})}),
      },
    });
    vm.runInContext(source,cx);
    const cfg = {branch,pilot:[code],mode:"SEND"};
    cx.cwConfig_=()=>cfg;
    cx.cwDirectory_=()=>new Map([[code,{code, staff, profileId:"fake", students:new Map()}]]);
    cx.cwActive_=()=>{};
    cx.cwRead_=()=>({board:{members:["HV1"],excluded:[]}});
    let active=0;
    cx.cwCall_=(_:unknown,op:string,body:{mode:string})=>{
      assert.equal(body.mode,"READ_ONLY");
      calls.push(op);
      return {ok:true,active};
    };
    assert.throws(()=>cx.classWebStartReadOnly());
    cfg.mode="READ_ONLY";
    assert.equal(calls.length,0);
    assert.throws(()=>cx.classWebStartReadOnly());
    assert.equal(triggers.length,0);
    active=1;
    cx.classWebStartReadOnly();
    cx.classWebStartReadOnly();
    assert.deepEqual(triggers,["classWebTick"]);
    assert.deepEqual(calls,["pilot","pilot","pilot"]);
  }
});

test("tick sends the same pilot scope through claim/result and refuses stray jobs", () => {
  const props = new Map<string,string>();
  const calls: string[] = [];
  const cx = vm.createContext({
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    PropertiesService:{getScriptProperties:()=>({
      getProperty:(k:string)=>props.get(k),
      setProperties:(v:Record<string,string>)=>Object.entries(v).forEach(([k,x])=>props.set(k,x)),
    })},
  });
  vm.runInContext(source,cx);
  const pilot = ["WW00001"];
  cx.cwConfig_=()=>({mode:"READ_ONLY",pilot});
  cx.cwDirectory_=()=>new Map();
  cx.cwValidate_=()=>({c:{},book:{}});
  cx.cwRead_=()=>({board:{}});
  const jobs = ["WW00001", "", "WW00002"];
  cx.cwCall_=(_:unknown,op:string,body:{scope:string[];invalidAssignment?:boolean})=>{
    assert.deepEqual([...body.scope],pilot);
    assert.equal(body.invalidAssignment,undefined);
    calls.push(op);
    if (op !== "claim") return {ok:true};
    const code = jobs.shift();
    return code ? {job:"j",kind:"READ",lease:"lease",code,roster:[]} : {job:null};
  };
  cx.classWebTick();
  assert.throws(()=>cx.classWebTick(),/ngoài phạm vi/);
  assert.deepEqual(calls,["pilot","claim","result","claim","claim"]);
});

test("bridge binds Portal to a unique student, verifies branch, uses existing Office policy", () => {
  const sheet = {getName:()=>"Minitest.Mocktest",getSheetId:()=>42};
  const book = {getId:()=>"class",getUrl:()=>"https://example.invalid/class",getSheetByName:()=>sheet};
  const cx = vm.createContext({
    Session:{getEffectiveUser:()=>({getEmail:()=>"it@wewin.edu.vn"})},
    SpreadsheetApp:{openById:()=>book},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=>"ON"})},
  });
  const code = process.env.CLASS_WEB_TEST_LIBRARY ? legacy : `
    const WW_DAILY_BUNDLE_CFG={}, WW_FINAL_REVIEW_CFG={}, AIFB_CFG={MINITEST_SHEET:"Minitest.Mocktest"};
    function WW_safeText_(v){return String(v).trim()}
    function EPBL_getSpreadsheetIdFromUrl_(url){return url.split("/d/")[1]}
    function AIFB_getMinitestSheetCacheKeyV2_(sheet){return String(sheet.getSheetId())}
    function AIFB_buildOfficeMinitestMail_(ss,options){return {body:options.feedbackMetaByRow[0].studentName}}
  `;
  vm.runInContext(code+"\n"+bridge,cx);
  cx.WW_getPortalMysqlSyncConfig_=()=>({enabled:true,url:"https://portal.invalid/api/index.php",secret:"x".repeat(40)});
  cx.WW_getClassCode_=()=>"WW00001";
  cx.WW_getClassDisplayName_=()=>"Test";
  cx.WW_detectAttendanceBranch_=()=>"NTL";
  let posted=0;
  cx.WW_postPortalSyncPayload_=()=>{posted++;return {ok:true,synced:1}};
  const student={studentId:"HV1",studentName:"Test Name",profileUrl:"https://docs.google.com/spreadsheets/d/profile",profileFileId:"profile"};
  cx.WW_getClassStudentsFromFeedback_=()=>[student];
  const mocktest={classId:"class",classSpreadsheetId:"class",testKey:"key",testUid:"uid"};
  const record={...student,mocktest,mocktests:[mocktest]};
  const payload={action:"sync_minitest_bundle",schemaVersion:1,idempotencyKey:"CLASSWEB|demo",
    class:{classId:"class",spreadsheetId:"class",spreadsheetUrl:book.getUrl(),classCode:"WW00001",branchCode:"NTL"},
    students:[record]};
  for (const bad of [{profileUrl:"https://example.invalid/d/profile"},
    {mocktest:{...mocktest,classId:"different"}},{mocktests:[{...mocktest,classSpreadsheetId:"other"}]}])
    assert.throws(()=>cx.WW_classWebPortal({...payload,students:[{...record,...bad}]}));
  assert.throws(()=>cx.WW_classWebPortal({...payload,students:[student,student]}));
  assert.throws(()=>cx.WW_classWebPortal({...payload,class:{...payload.class,branchCode:"XVNT"}}));
  assert.throws(()=>cx.WW_classWebPortal({...payload,students:[{...student,profileFileId:"other"}]}));
  assert.equal(posted,0);
  assert.equal(cx.WW_classWebPortal(payload).synced,1);
  assert.equal(posted,1);
  const message=cx.WW_classWebOffice("class","WW00001","NTL",{key:"key",label:"Demo"},
    [{...student,marks:["3/5","4/5","",""],mocktest:{classType:"SMALL"}}]);
  assert.match(message.body,/Test Name/);
  cx.Session.getEffectiveUser=()=>({getEmail:()=>"other@example.invalid"});
  assert.throws(()=>cx.WW_classWebPortal(payload));
  assert.equal(posted,1);
});

test("unrelated TA2 error cannot block a valid pilot or another class in ALL", () => {
  const warnings:string[]=[];
  const cx=vm.createContext({console:{warn:(message:string)=>warnings.push(message)}});
  vm.runInContext(source,cx);
  const rows=[["WW00002","Bad","","","","#REF!"],["WW00001","Good","","","","Trần An"]];
  cx.SpreadsheetApp={openById:()=>({getSheetByName:(name:string)=>({
    getLastRow:()=>14,getRange:()=>({
      getDisplayValues:()=>name==="ClassList"?rows:[["Good","","WW00001"],["Bad","","WW00002"]],
      getRichTextValues:()=>[[null],[null]],getFormulas:()=>[["url"],["url"]],
    }),
  })})};
  cx.cwLink_=()=>"profile";
  const cfg={get:()=>"",branch:"NTL",columns:cx.cwStaffColumns_({TA:[5,6]}),pilot:["WW00001"]};
  assert.equal(cx.cwDirectory_(cfg).get("WW00001").staff[0].name,"Trần An");
  assert.equal(warnings.length,0);
  cfg.pilot=["ALL"];
  assert.deepEqual([...cx.cwDirectory_(cfg).keys()],["WW00001"]);
  assert.equal(warnings.length,1);
});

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
  const cfg = { get: () => "", branch: "NTL", mode:"SEND", bridge:{version:1} };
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
      { policy: {classType:"SMALL"} },
      { getSheetByName: () => null },
      { name: "STARTERS 1", profileId: "x" },
      { id: "t", skills: ["L", "R", "W", "S"], label: "Bài 1", index: 1, key: "k" },
      { code: "HV1", name: "Demo" },
      { studentId: "HV1", studentName: "Demo" },
      f,
    );
  assert.equal(run().mocktest.average, 5);
  assert.match(run().reportText, /Tiến bộ/);
  f.values["T:t:1:HV1"] = "2/3";
  f.values["T:t:2:HV1"] = "2/3";
  assert.throws(run);
});

test("describeCellKey formats all five cell types in plain Vietnamese", () => {
  const roster = [{ code: "HV1", name: "Nguyễn An" }];
  assert.equal(
    describeCellKey("D:2026-12-22:att:HV1", board, roster),
    "Nguyễn An (HV1) · Điểm danh (22/12/2026)",
  );
  assert.equal(
    describeCellKey("D:2026-12-22:daily:HV1", board, roster),
    "Nguyễn An (HV1) · Điểm buổi học (22/12/2026)",
  );
  assert.equal(
    describeCellKey("D:2026-12-22:lesson:3", board, roster),
    "Báo bài · Bài tập về nhà (22/12/2026)",
  );
  assert.equal(
    describeCellKey("T:t:0:HV1", board, roster),
    "Nguyễn An (HV1) · Test · Nghe",
  );
  assert.equal(
    describeCellKey("F:H:HV1", board, roster),
    "Nguyễn An (HV1) · Nhận xét · Tiêu chí",
  );
});

test("parseClipboardGrid keeps quoted multiline cells on the same student row and rejects malformed quotes", () => {
  const sheetsCopy =
    '"Dòng 1\nDòng 2"\t"Ô 2"\r\n"HV2 dòng 1\n""trích dẫn""\ndòng 2"\tÔ 2 HV2\r\n';
  assert.deepEqual(parseClipboardGrid(sheetsCopy), [
    ["Dòng 1\nDòng 2", "Ô 2"],
    ['HV2 dòng 1\n"trích dẫn"\ndòng 2', "Ô 2 HV2"],
  ]);
  assert.deepEqual(parseClipboardGrid('"Một ô\nhai dòng"'), [["Một ô\nhai dòng"]]);
  assert.deepEqual(parseClipboardGrid("8/10\t9/10\n7/10\t8,5/10\n"), [
    ["8/10", "9/10"],
    ["7/10", "8,5/10"],
  ]);
  assert.equal(parseClipboardGrid('"Chưa đóng ngoặc\nDòng 2\tCột 2'), null);
  assert.equal(parseClipboardGrid('"Sai"ngoặc\tCột 2'), null);
});

test("cwWrite_ refuses allocating a new column for previous-month or archived dates, allows existing column", () => {
  const cx = vm.createContext({
    Utilities: {
      formatDate: (d: Date) => new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10),
    },
  });
  vm.runInContext(source, cx);
  cx.cwDay_ = () => "2027-01-01";
  const makeSheet = (grid: unknown[][]) => ({
    getMaxColumns: () => 10,
    getLastRow: () => grid.length,
    getDataRange: () => ({ getValues: () => grid, getDisplayValues: () => grid.map((r) => r.map(String)) }),
    getRange: (r: number, c: number) => ({
      canEdit: () => true,
      getFormula: () => "",
      getValue: () => grid[r - 1]?.[c - 1] ?? "",
      getDisplayValue: () => String(grid[r - 1]?.[c - 1] ?? ""),
      setValue: (v: unknown) => {
        grid[r - 1][c - 1] = v;
      },
    }),
  });
  const historyRows = [
    ["LỊCH SỬ", "", ""],
    ["Mã", "Tên", "01/01/2027"],
  ];
  const book = {
    getSheetByName: (name: string) =>
      name === "History-DiemDanh" ? makeSheet(historyRows) : null,
  };
  const liveRows = [
    ["", "", "", ""],
    ["Mã", "Tên", "31/12/2026", ""],
    ["HV1", "An", "", ""],
  ];
  const attSheet = makeSheet(liveRows);
  const state = {
    board: { ...board, values: {} },
    tests: [],
    fb: { index: new Map() },
    mini: { index: new Map() },
    tabs: {
      att: {
        sheet: attSheet,
        rows: liveRows.map((r) => r.map(String)),
        index: new Map([["HV1", 3]]),
        header: 2,
        dates: new Map([["2026-12-31", 3]]),
      },
      daily: {
        sheet: makeSheet([["", "", ""], ["Mã", "Tên", ""], ["HV1", "An", ""]]),
        rows: [["", "", ""], ["Mã", "Tên", ""], ["HV1", "An", ""]],
        index: new Map([["HV1", 3]]),
        header: 2,
        dates: new Map(),
      },
      lesson: {
        sheet: makeSheet([["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""]]),
        rows: Array.from({ length: 7 }, () => ["", "", ""]),
        index: new Map(),
        header: 1,
        dates: new Map(),
      },
    },
  };
  // 1. Existing column from previous month is ALLOWED.
  cx.cwWrite_(book, state, {
    payload: { cycle: board.cycle },
    patches: {
      "D:2026-12-31:att:HV1": { cycle: board.cycle, unit: "D:2026-12-31", base: "", value: "Đúng giờ" },
    },
  });
  assert.equal(liveRows[2][2], "'Đúng giờ");
  // 2. Missing column from previous month is REJECTED.
  assert.throws(
    () =>
      cx.cwWrite_(book, state, {
        payload: { cycle: board.cycle },
        patches: {
          "D:2026-12-30:daily:HV1": { cycle: board.cycle, unit: "D:2026-12-30", base: "", value: "8/10" },
        },
      }),
    /Ngày đã lưu trữ hoặc khác tháng hiện tại/,
  );
  // 3. Missing column in current month that is ALREADY in History-DiemDanh is REJECTED.
  assert.throws(
    () =>
      cx.cwWrite_(book, state, {
        payload: { cycle: board.cycle },
        patches: {
          "D:2027-01-01:att:HV1": { cycle: board.cycle, unit: "D:2027-01-01", base: "", value: "Vắng" },
        },
      }),
    /Ngày đã lưu trữ hoặc khác tháng hiện tại/,
  );
});

test("actor enforces JSON content-type and normalized NEXT_PUBLIC_ADMIN_ORIGIN on mutations", async () => {
  const prev = process.env.NEXT_PUBLIC_ADMIN_ORIGIN;
  try {
    process.env.NEXT_PUBLIC_ADMIN_ORIGIN = "https://admin.wewin.edu.vn/";
    await assert.rejects(
      actor(
        new Request("http://127.0.0.1:3002/api/my-classes/NTL-WW00001/draft", {
          method: "PATCH",
          headers: { "content-type": "text/plain", origin: "https://admin.wewin.edu.vn" },
        }),
      ),
      { status: 403 },
    );
    await assert.rejects(
      actor(
        new Request("http://127.0.0.1:3002/api/my-classes/NTL-WW00001/draft", {
          method: "PATCH",
          headers: { "content-type": "application/json", origin: "https://evil.example" },
        }),
      ),
      { status: 403 },
    );
    // Valid proxied origin (even with trailing slash in env) passes the 403 origin check and reaches Next.js session cookies().
    await assert.rejects(
      actor(
        new Request("http://127.0.0.1:3002/api/my-classes/NTL-WW00001/draft", {
          method: "PATCH",
          headers: { "content-type": "application/json", origin: "https://admin.wewin.edu.vn" },
        }),
      ),
      (err: Error & { status?: number }) => err.status !== 403 && /cookies/i.test(err.message),
    );
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_ADMIN_ORIGIN;
    else process.env.NEXT_PUBLIC_ADMIN_ORIGIN = prev;
  }
});

test("classWebCheckLibrary runs read-only in WRITE mode, validates Attendance/Zalo sheets, and rejects SEND", () => {
  const sheets: Record<string, Record<string, string[][]>> = {
    ["A".repeat(30)]: {
      ATTENDANCE_LOG: [["Ngày học"]],
      TUTOR_SUBMISSION_LOG: [["Ngày học"]],
    },
    ["Z".repeat(30)]: {
      CONTACTS: [["Mã HV"]],
      DAILY_QUEUE: [["Ngày học"]],
      FINAL_REVIEW: [["Trạng thái"]],
      MINITEST_REVIEW_AUDIT: [["Run ID"]],
      ZALO_LOG: [[
        "Thời gian gửi", "Loại tin", "Tên lớp", "Mã HV", "Tên học viên",
        "SĐT/Zalo UID", "Ngày học / Kỳ báo cáo", "Trạng thái", "Message ID", "Lỗi", "Hash nội dung",
      ]],
      _ProfileMessageReceipts: [["Hash", "Kind", "State", "MessageId", "UpdatedAt"]],
      _ProfileMembershipGate: [["Enabled"], ["FALSE"]],
    },
  };
  const cx = vm.createContext({
    SpreadsheetApp: {
      openById: (id: string) => ({
        getSheetByName: (name: string) => {
          const rows = sheets[id]?.[name];
          if (!rows) return null;
          return {
            getSheetId: () => name,
            getLastRow: () => rows.length,
            getRange: (r: number, c: number, nr = 1, nc = 1) => ({
              getValue: () => (rows[r - 1]?.[c - 1] === "TRUE" ? true : rows[r - 1]?.[c - 1] ?? ""),
              getDisplayValues: () =>
                rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
            }),
          };
        },
      }),
    },
  });
  vm.runInContext(source, cx);
  let mode = "WRITE";
  cx.cwConfig_ = () => ({
    branch: "NTL",
    mode,
    get: (k: string) => (k === "ZALO_ID" ? "Z".repeat(30) : k === "OFFICE_MAIL" ? "OFF" : ""),
  });
  cx.WeWINLIB.WW_classWebStatus = () => ({
    version: 1,
    portalReady: true,
    attendanceId: "A".repeat(30),
    finalTemplate: "TPL",
  });
  cx.WeWINLIB.WW_classWebOffice = () => null;
  const report = JSON.parse(JSON.stringify(cx.classWebCheckLibrary()));
  assert.equal(report.mode, "WRITE");
  assert.equal(report.portalReady, true);
  assert.equal(report.attendanceReady, true);
  assert.equal(report.zaloSheetsReady, true);
  assert.equal(report.membershipGateEnabled, false);
  mode = "SEND";
  assert.throws(() => cx.classWebCheckLibrary(), /trước khi bật SEND/);
});

test("cwPublish_ matches Master class name with teacher suffix against WeWINLIB base class name", () => {
  const cx = vm.createContext({
    SpreadsheetApp: { openById: () => ({}), flush() {} },
    Utilities: { formatDate: () => "2026-12-16" },
  });
  vm.runInContext(source, cx);
  cx.PROFILE_SEND_load_ = () => ({ disabled: false });
  cx.cwVerifiedMember_ = () => true;
  cx.cwStudent_ = () => {};
  cx.cwPortal_ = () => {};
  cx.cwAttendance_ = () => {};
  const id = "HV1";
  const c = {
    code: "WW00001",
    profileId: "P".repeat(30),
    name: "STARTERS A - MS. AN",
    staff: [{ role: "GV1", name: "An" }],
    students: new Map([[id, { id, name: "An", active: true, file: "F".repeat(30), note: "", start: "" }]]),
  };
  const unit = "D:2026-12-16";
  const values = { [unit + ":att:" + id]: "Đúng giờ", [unit + ":lesson:0"]: "Unit 1" };
  const job = {
    deliveries: [],
    publication: {
      id: "pub-name-suffix",
      createdAt: "2026-12-16T10:00:00Z",
      snapshot: {
        unit,
        cycle: "c",
        edition: 0,
        values,
        roster: [{ code: id, name: "An" }],
        summary: { included: [id], skipped: [], problems: [], zalo: false },
      },
    },
  };
  const out = { deliveries: [] as { channel: string; state: string }[] };
  cx.cwPublish_(
    { branch: "NTL", mode: "SEND", bridge: { attendanceId: "A" }, get: () => "Z" },
    c,
    {},
    { board: { cycle: "c", members: [id], values, zalo: false }, tests: [], policy: {} },
    job,
    out,
    Date.now(),
  );
  assert.ok(out.deliveries.some((d) => d.channel === "PORTAL" && d.state === "DONE"));
  assert.ok(out.deliveries.some((d) => d.channel === "ATTENDANCE" && d.state === "DONE"));
});

test("cwPublish_ follows _ProfileMembershipGate switch identically to WeWINLIB", () => {
  const cx = vm.createContext({
    SpreadsheetApp: { openById: () => ({}), flush() {} },
    Utilities: { formatDate: () => "2026-12-16" },
  });
  vm.runInContext(source, cx);
  const id = "HV1";
  const c = {
    code: "WW00001",
    profileId: "P".repeat(30),
    name: "STARTERS A",
    staff: [{ role: "GV1", name: "An" }],
    students: new Map([[id, { id, name: "An", active: true, file: "F".repeat(30), note: "", start: "" }]]),
  };
  // When gate is enforced (!disabled), deferred/mismatched registry rows are still rejected.
  cx.PROFILE_SEND_check_ = () => ({
    allowed: true,
    reason: "DEFERRED_UNCHANGED",
    classCode: c.code,
    branchCode: "WeWIN01",
    profileFileId: c.profileId,
  });
  assert.equal(cx.cwVerifiedMember_({ disabled: false }, c, "WeWIN01", id, "2026-12-16"), false);
  // When gate is disabled (Enforced = FALSE in central Zalo sheet), publish proceeds using Master + Profile verification.
  cx.PROFILE_SEND_load_ = () => ({ disabled: true });
  cx.cwStudent_ = () => {};
  cx.cwPortal_ = () => {};
  cx.cwAttendance_ = () => {};
  const unit = "D:2026-12-16";
  const values = { [unit + ":att:" + id]: "Đúng giờ", [unit + ":lesson:0"]: "Unit 1" };
  const job = {
    deliveries: [],
    publication: {
      id: "pub-gate-off",
      createdAt: "2026-12-16T10:00:00Z",
      snapshot: {
        unit,
        cycle: "c",
        edition: 0,
        values,
        roster: [{ code: id, name: "An" }],
        summary: { included: [id], skipped: [], problems: [], zalo: false },
      },
    },
  };
  const out = { deliveries: [] as { channel: string; state: string }[] };
  cx.cwPublish_(
    { branch: "NTL", mode: "SEND", bridge: { attendanceId: "A" }, get: () => "Z" },
    c,
    {},
    { board: { cycle: "c", members: [id], values, zalo: false }, tests: [], policy: {} },
    job,
    out,
    Date.now(),
  );
  assert.ok(out.deliveries.some((d) => d.channel === "PORTAL" && d.state === "DONE"));
  assert.ok(out.deliveries.some((d) => d.channel === "ATTENDANCE" && d.state === "DONE"));
});
