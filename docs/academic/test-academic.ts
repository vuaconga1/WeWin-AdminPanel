import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { test } from "node:test";
import { canViewAcademic } from "../../src/lib/academic-access";
import { getHeadcounts, packetSchema, verifySignature } from "../../src/server/academic/contract";
import { isTutorClass, summarizeClass } from "../../src/server/academic/metrics";

const rawScript = readFileSync(new URL("./Code.gs", import.meta.url), "utf8");
const run = (js: string) => JSON.parse(JSON.stringify(vm.runInNewContext(rawScript + "\n" + js)));
const testClass = {
  profileId: "A".repeat(30), code: "WW00001", name: "TUTOR — Lớp A", teacher: "GV A", schedule: "",
  availability: "active" as const, roster: [{ code: "HV1", name: "Mẫu" }, { code: "HV2", name: "Mẫu" }],
};
const sample = (title: string, columns: string[], rows: string[][]) => ({ title, columns, rows });

test("Academic dashboard scores valid fractions for active student IDs only", () => {
  const columns = ["Mã", "Tên", "L", "S"];
  const live = {
    tests: [sample("Test 09/12/2026", columns, [["hv1", "Mẫu", "4,5/9", "0/5"],
      ["HV2", "Mẫu", "4.5/9", ""], ["HV3", "Mẫu", "9/9", "9/9"]]),
    sample("Test 05/12/26", columns, [["HV1", "Mẫu", "7/9", ""]]),
    sample("Test 10/12/2026", columns, [["HV1", "Mẫu", "11/10", "1/0"]])],
    feedback: [sample("Nhận xét", ["Mã", "Tên", "Cần cải thiện"], [["hv1", "Mẫu", "Có nhận xét"],
      ["HV2", "Mẫu", "#N/A"], ["HV3", "Mẫu", "Đã chuyển lớp"]])],
  };
  const result = summarizeClass(testClass, live);
  assert.deepEqual(result.latestTest, { title: "Test 09/12/2026", date: "2026-12-09", percent: 37.5, belowThreshold: true, students: 2 });
  assert.deepEqual(result.feedback, { done: 1, total: 2 });
  assert.equal(isTutorClass(testClass.name), true);
  assert.equal(isTutorClass("TUTORIAL 1"), false);
  assert.deepEqual(summarizeClass({ ...testClass, availability: "unverified" }, live),
    { tutor: true, latestTest: null, feedback: null, tracking: null });
  const at = (fraction: string) => summarizeClass(testClass, { tests: [sample("Test", columns, [["HV1", "Mẫu", fraction, ""]])] }).latestTest;
  assert.equal(at("6/10")?.belowThreshold, false);
  assert.equal(at("5.999/10")?.belowThreshold, true);
});

test("tracking uses the union of observed past dates, never today or an unavailable source", () => {
  const now = new Date("2026-12-08T18:00:00Z"); // 01:00 Dec 9 in Vietnam
  const live = {
    attendance: [sample("Điểm danh", ["Mã", "Tên", "05/12/2026", "08/12/2026", "09/12/2026", "31/11/2026"],
      [["HV1", "Mẫu", "Đúng giờ", "", "Đúng giờ", "Đúng giờ"]])],
    lessons: [sample("Báo bài", ["Ngày", "Nội dung"], [["05/12/2026", "Buổi 1"], ["05/12/2026", "Bổ sung"],
      ["06/12/2026", "Học bù"], ["09/12/2026", "Hôm nay"]])],
  };
  assert.deepEqual(summarizeClass(testClass, live, now).tracking, { days: 3, attendance: 1, lessons: 2 });
  assert.equal(summarizeClass(testClass, { attendance: live.attendance }, now).tracking, null);
  assert.equal(summarizeClass(testClass, { attendance: [], lessons: [] }, now).tracking, null);
  assert.deepEqual(summarizeClass(testClass, { ...live, lessons: [] }, now).tracking, { days: 2, attendance: 1, lessons: 0 });
});

test("Academic permissions exclude Office and unauthenticated users", () => {
  assert.equal(canViewAcademic("ADMIN"), true);
  assert.equal(canViewAcademic("ACA"), true);
  assert.equal(canViewAcademic("TEACHER"), false);
  assert.equal(canViewAcademic("TA"), false);
  assert.equal(canViewAcademic("LEADER"), true);
  assert.equal(canViewAcademic("OFFICE"), false);
  assert.equal(canViewAcademic(undefined), false);
});

test("signatures bind branch, body and timestamp; malformed detail is rejected", () => {
  const clock = Date.parse("2026-12-05T09:00:00Z");
  const stamp = String(clock / 1000), secret = "test".repeat(8);
  const raw = Buffer.from('{"kind":"directory"}');
  const signature = createHmac("sha256", secret).update("NTL\n" + stamp + "\n").update(raw).digest("hex");
  assert.equal(verifySignature("NTL", stamp, signature, raw, secret, clock), true);
  assert.equal(verifySignature("XVNT", stamp, signature, raw, secret, clock), false);
  assert.equal(verifySignature("NTL", stamp, signature, Buffer.from("{}"), secret, clock), false);
  assert.equal(verifySignature("NTL", stamp, signature, raw, secret, clock + 301000), false);
  assert.equal(packetSchema.safeParse({
    kind: "detail", observedAt: new Date(clock).toISOString(), records: [{
      profileId: "A".repeat(30), section: "feedback", period: "live", status: "ok",
      tables: [{ title: "x", columns: ["one"], rows: [["x", "y"]] }],
    }],
  }).success, false);
});

test("current totals deduplicate people without collapsing distinct enrollments", () => {
  const base = { profileId: "A".repeat(30), code: "WW00001", name: "Lớp A", teacher: "", schedule: "",
    availability: "active" as const };
  const a = { code: "HV001", name: "Tên trùng" }, b = { code: "HV002", name: "Tên trùng" };
  assert.deepEqual(getHeadcounts([
    { ...base, roster: [a,a] }, { ...base, roster: [b, { ...a, code: "hv001" }] },
    { ...base, availability: "unverified", roster: [{ code: "HV003", name: "C" }] },
  ]), { classes: 2, students: 2, enrollments: 3 });
  assert.deepEqual(run(`[
    acaActiveStudent_('Bảo lưu từ 01/12/2026 đến 20/12/2026','','2026-12-05'),
    acaActiveStudent_('Bảo lưu từ 01/12/2026 đến 20/12/2026','','2026-12-21'),
    acaActiveStudent_('Đã nghỉ','','2026-12-05'), acaActiveStudent_('','07/12/26','2026-12-05')
  ]`), [false,true,false,false]);
});

test("monthly Mini/Mocktest preserves each frozen roster, the raw fraction and blank scores", () => {
  const result = run(`acaHistoryBlocks_([
    ['BACKUP THÁNG 11/2026'],['','','Mock 1'],['Mã HV','Họ tên','L','S'],
    ['HV2','Trùng tên','4,5/9',''],['HV1','Trùng tên','0/9','2/10'],
    ['BACKUP THÁNG 12/2026'],['','','Mock 1'],['Mã HV','Họ tên','L','S'],
    ['HV1','Trùng tên','3/9',''],['HV2','Trùng tên','5/9','']
  ],'tests').map(b=>[b.period,acaTables_(b.grid,'tests','Mini')[0].rows])`);
  assert.deepEqual(result, [
    ["2026-11", [["HV2","Trùng tên","4,5/9",""],["HV1","Trùng tên","0/9","2/10"]]],
    ["2026-12", [["HV1","Trùng tên","3/9",""],["HV2","Trùng tên","5/9",""]]],
  ]);
});

test("history marker offsets cover attendance, lessons and old Daily blocks", () => {
  const result = run(`[
    acaHistoryBlocks_([['BACKUP ARCHIVE 2026-11 | DiemDanh'],['Tiêu đề'],['Mã HV','Họ tên','05/11/2026'],['HV1','Mẫu','Đúng giờ']],'attendance')
      .map(b=>acaTables_(b.grid,'attendance','Điểm danh')[0].rows[0]),
    acaHistoryBlocks_([['THÁNG 2026-11'],['Day','Example','05/11/2026'],['Lesson','','Ôn tập']],'lessons')
      .map(b=>acaTables_(b.grid,'lessons','Báo bài')[0].rows[0].slice(0,2)),
    acaHistoryBlocks_([['ARCHIVE TIME'],['SOURCE FILE'],['DAY COLUMNS'],[],['Tiêu đề'],['Mã HV','Họ tên','05/11/2026'],['HV2','Mẫu','7']],'daily')
      .map(b=>acaTables_(b.grid,'daily','Daily','split').map(t=>[t.period,t.rows[0]]))
  ]`);
  assert.deepEqual(result, [[["HV1","Mẫu","Đúng giờ"]],[["05/11/2026","Ôn tập"]],[[["2026-11",["HV2","Mẫu","7"]]]]]);
});

test("directory uses official master links and excludes archived classes with stale links", () => {
  const result = run(`
    const ids = ['A','B','C'].map(x=>x.repeat(30));
    const values = [
      ['Lớp A','','WW00001 - Teacher: Cô A - T4 09:00'],['','Học viên A','','','01/11/26','','','hv1'],
      ['','Học viên B','','','01/11/26','','Bảo lưu','hv2'],
      ['Lớp cũ','','WW00002 - Teacher: Cô B'],['','Không tính','','','01/11/26','','','hv3'],
      ['Chưa đọc','','WW00003 - Teacher: Cô C'],
      ['','END'],['','Không tính sau END','','','01/11/26','','','hv4']
    ];
    const links = ids.map(id=>'https://docs.google.com/spreadsheets/d/'+id+'/edit');
    const folder=(key, files)=>({getId:()=>key,isTrashed:()=>false,
      getFolders:()=>({hasNext:()=>false}),getFilesByType:()=>({hasNext:()=>files.length,
        next:()=>({getId:()=>files.shift(),getLastUpdated:()=>new Date(),isTrashed:()=>false})})});
    const DriveApp={getFolderById:id=>id==='active'?folder(id,[ids[0]]):folder(id,[ids[1]]),
      getFileById:()=>{throw Error('not readable');}};
    const MimeType={GOOGLE_SHEETS:'sheet'};
    const Utilities={formatDate:()=> '2026-12-05'};
    const SpreadsheetApp={openById:()=>({getSheetByName:()=>({
      getLastRow:()=>values.length+2,
      getRange:(_r,c)=>c===1?{getDisplayValues:()=>values}:{
        getRichTextValues:()=>values.map(()=>[null]),getFormulas:()=>values.map(()=>['']),
        getDisplayValues:()=>values.map((_,i)=>[{0:links[0],3:links[1],5:links[2]}[i]||''])
      }
    })})};
    acaDirectory_({active:['active'],archive:['archive'],master:'master',only:[]})
      .map(c=>[c.code,c.availability,c.teacher,c.schedule,c.roster.map(s=>s.code)]);
  `);
  assert.deepEqual(result, [["WW00001","active","Cô A","T4 09:00",["HV1"]],["WW00003","unverified","Cô C","",[]]]);
});
