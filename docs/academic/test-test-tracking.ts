import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  addDaysIso,
  nextMonthKey,
  parseSheetDate,
  parseTestTrackingWorkbook,
} from "../../src/server/academic/test-tracking";

/** Minimal valid ZIP writer (stored/deflated) to build synthetic .xlsx workbooks in tests. */
function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const comp = deflateRawSync(entry.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(entry.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, comp);
    cdParts.push(cd);
    offset += local.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function xmlEsc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function colRef(col: number): string {
  return String.fromCharCode(65 + col);
}

type CellSpec = string | { serial: number; dateStyle?: boolean };

function buildWorksheetXml(rows: CellSpec[][]): string {
  const rowXml = rows
    .map((cells, r) => {
      const cellXml = cells
        .map((cell, c) => {
          const ref = `${colRef(c)}${r + 1}`;
          if (typeof cell === "string") {
            if (!cell) return "";
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(cell)}</t></is></c>`;
          }
          const style = cell.dateStyle ? ' s="1"' : "";
          return `<c r="${ref}"${style}><v>${cell.serial}</v></c>`;
        })
        .filter(Boolean)
        .join("");
      return `<row r="${r + 1}">${cellXml}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
}

function buildWorkbook(sheets: Array<{ name: string; hidden?: boolean; rows: CellSpec[][] }>): Buffer {
  const sheetTags = sheets
    .map(
      (s, i) =>
        `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`,
    )
    .join("");
  const relTags = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");

  const entries: Array<{ name: string; data: Buffer }> = [
    {
      name: "xl/workbook.xml",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`,
        "utf8",
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags}</Relationships>`,
        "utf8",
      ),
    },
    {
      name: "xl/styles.xml",
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
        "utf8",
      ),
    },
  ];
  sheets.forEach((s, i) => {
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(buildWorksheetXml(s.rows), "utf8"),
    });
  });
  return buildZip(entries);
}

const STANDARD_HEADER: CellSpec[] = [
  "THÁNG",
  "Tên Lớp",
  "Loại Test",
  "Ngày Test",
  "Deadline Report GV",
  "Ngày GV Nộp",
  "Trạng Thái GV",
  "Deadline Office",
  "Ngày Office Gửi",
  "Trạng Thái Office",
  "Lịch Họp PH (Dự kiến)",
];

test("date helpers reject bogus 1900 dates and compute month rollover cleanly", () => {
  assert.equal(parseSheetDate("13/01/1900"), "");
  assert.equal(parseSheetDate("1900-01-06"), "");
  assert.equal(parseSheetDate("05/12/2026"), "2026-12-05");
  assert.equal(parseSheetDate("5/1/2027"), "2027-01-05");
  assert.equal(addDaysIso("2026-12-20", 14), "2027-01-03");
  assert.equal(nextMonthKey("2026-12"), "2027-01");
});

test("parseTestTrackingWorkbook skips template & hidden tabs, computes Final parent meetings, handles sheet quirks", () => {
  // Excel serial 46361 = 2026-12-05; 46392 = 2027-01-05; 14 = 1900-01-13 (bogus artifact)
  const workbook = buildWorkbook([
    {
      name: "MẪU (No Edit)",
      rows: [
        ["GIÁO VIÊN: MẪU"],
        ["GV ĐIỀN PHẦN NÀY"],
        STANDARD_HEADER,
        ["12", "K12-A", "Final Test", "05/12/2026", "12/12/2026", "", "", "15/12/2026", "", "Chờ", "19/12/2026"],
      ],
    },
    {
      name: "MR KHÁNH",
      hidden: true,
      rows: [
        ["GIÁO VIÊN: MR KHÁNH"],
        STANDARD_HEADER,
        [],
        ["12", "HIDDEN CLASS", "Final Test", "05/12/2026"],
      ],
    },
    {
      name: "MR. BẢO ",
      rows: [
        ["GIÁO VIÊN: MR. BẢO"],
        ["GV ĐIỀN PHẦN NÀY"],
        [...STANDARD_HEADER, "Link đề thi"],
        [
          "12",
          "IELTS Foundation",
          "Final Test",
          { serial: 46361, dateStyle: true },
          "12/12/2026",
          "10/12/2026",
          "Đúng hạn",
          "15/12/2026",
          "",
          "Chờ",
          "19/12/2026",
          "https://drive.google.com/drive/folders/abc123",
        ],
        [
          "1",
          "IELTS Mindset 2",
          "Mock Test",
          { serial: 46392, dateStyle: true },
          "",
          "",
          "",
          "",
          "",
          "Chờ",
          "-",
          "javascript:alert(1)",
        ],
      ],
    },
    {
      name: "MS. DƯƠNG",
      rows: [
        ["GIÁO VIÊN: MS. DƯƠNG"],
        ["GV ĐIỀN PHẦN NÀY"],
        [
          "THÁNG",
          "Tên Lớp",
          "Loại Test",
          "Ngày Test",
          "Deadline Report GV",
          "Ngày GV Nộp",
          "Trạng Thái GV",
          "Deadline Office",
          "Ngày Office Gửi",
          "Trạng Thái Office",
          "Nội dung Test",
        ],
        ["12", "KET 01 XVNT", "Final", "20/12/2026", "", "", "", "", "", "Chờ", "Unit 1-10 Speaking + Reading"],
        ["12", "KET 02 XVNT", "Mini Test", "18/12/2026", "", "", "Done", "", "", "done", "Unit 5"],
      ],
    },
    {
      name: "MS. MỸ ÁI",
      rows: [
        ["GIÁO VIÊN: MS. MỸ ÁI"],
        ["GV ĐIỀN PHẦN NÀY"],
        STANDARD_HEADER,
        ["THÁNG 11"],
        ["11", "Starters 1", "Mini Test", "10/11/2026", "17/11/2026", "", "Chờ", "20/11/2026", "", "Chờ", "-"],
        ["", "", "", "", { serial: 7, dateStyle: true }, "", "", "", "", "", { serial: 14, dateStyle: true }],
      ],
    },
  ]);

  const now = new Date("2026-12-24T08:00:00Z"); // 2026-12-24 in Asia/Bangkok
  const parsed = parseTestTrackingWorkbook(workbook, now);

  assert.equal(parsed.today, "2026-12-24");
  assert.equal(parsed.currentMonth, "2026-12");
  assert.equal(parsed.nextMonth, "2027-01");
  // Template & hidden tab excluded; trailing space trimmed on MR. BẢO
  assert.deepEqual(parsed.teachers, ["MR. BẢO", "MS. DƯƠNG", "MS. MỸ ÁI"]);
  assert.equal(parsed.items.length, 5);

  const baoFinal = parsed.items.find((x) => x.className === "IELTS Foundation")!;
  assert.equal(baoFinal.isFinal, true);
  assert.equal(baoFinal.testDate, "2026-12-05");
  assert.equal(baoFinal.parentMeetingDate, "2026-12-19");
  assert.equal(baoFinal.gvState, "done_on_time");
  assert.equal(baoFinal.officeState, "overdue");
  assert.equal(baoFinal.examLink, "https://drive.google.com/drive/folders/abc123");

  const baoMock = parsed.items.find((x) => x.className === "IELTS Mindset 2")!;
  assert.equal(baoMock.isFinal, false);
  assert.equal(baoMock.monthKey, "2027-01");
  assert.equal(baoMock.parentMeetingDate, null);
  assert.equal(baoMock.deadlineGv, "2027-01-12");
  assert.equal(baoMock.deadlineOffice, "2027-01-15");
  assert.equal(baoMock.examLink, null);

  // MS. DƯƠNG has K = "Nội dung Test": Final row must still compute parentMeetingDate = testDate + 14!
  const duongFinal = parsed.items.find((x) => x.className === "KET 01 XVNT")!;
  assert.equal(duongFinal.isFinal, true);
  assert.equal(duongFinal.testType, "Final Test");
  assert.equal(duongFinal.parentMeetingDate, "2027-01-03");
  assert.equal(duongFinal.note, "Unit 1-10 Speaking + Reading");
  assert.equal(duongFinal.gvState, "pending");

  // Manual "Done"/"done" without dates counts as done_on_time; Mini Test never has parent meeting
  const duongMini = parsed.items.find((x) => x.className === "KET 02 XVNT")!;
  assert.equal(duongMini.isFinal, false);
  assert.equal(duongMini.parentMeetingDate, null);
  assert.equal(duongMini.gvState, "done_on_time");
  assert.equal(duongMini.officeState, "done_on_time");

  // Past month overdue row preserved for "Quá hạn / Chưa xong tháng trước" filter; bogus 1900 row skipped
  const pastRow = parsed.items.find((x) => x.className === "Starters 1")!;
  assert.equal(pastRow.monthKey, "2026-11");
  assert.equal(pastRow.gvState, "overdue");
  assert.equal(pastRow.officeState, "overdue");
});
