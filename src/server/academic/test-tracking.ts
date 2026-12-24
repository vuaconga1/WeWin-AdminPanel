import { excelSerialToIsoDate, readXlsxWorkbook } from "./xlsx-reader";

const DEFAULT_SHEET_ID = "17EFr9Bal6rbDHNTTxJiUNKH36H8oMVQK5_bxXEgMByU";
const FETCH_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 60_000;
const MAX_XLSX_BYTES = 10 * 1024 * 1024;

export type TrackingState = "done_on_time" | "done_late" | "overdue" | "pending";

export type TestTrackingItem = {
  id: string;
  teacher: string;
  monthKey: string; // YYYY-MM or ""
  className: string;
  testType: string;
  isFinal: boolean;
  testDate: string; // YYYY-MM-DD or ""
  deadlineGv: string;
  gvSubmittedDate: string;
  gvRawStatus: string;
  gvState: TrackingState;
  deadlineOffice: string;
  officeSentDate: string;
  officeRawStatus: string;
  officeState: TrackingState;
  /** Only populated for Final / Final Test (+14 days after testDate). Always null for non-Final. */
  parentMeetingDate: string | null;
  note: string;
  examLink: string | null;
};

export type TestTrackingPayload = {
  fetchedAt: string;
  stale: boolean;
  today: string;
  currentMonth: string;
  nextMonth: string;
  months: string[];
  teachers: string[];
  items: TestTrackingItem[];
  warnings: string[];
};

type CacheEntry = {
  expiresAt: number;
  data: TestTrackingPayload;
};

let cache: CacheEntry | null = null;

function foldVi(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

export function bangkokToday(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDaysIso(isoDate: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

export function nextMonthKey(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return "";
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month === 12) return `${year + 1}-01`;
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** Parse date cell value (ISO, DD/MM/YYYY, D/M/YYYY, or Excel serial). Rejects bogus pre-2020 dates like 1900. */
export function parseSheetDate(raw: string): string {
  const text = (raw || "").trim();
  if (!text || text === "-" || text === "—") return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const year = Number(text.slice(0, 4));
    return year >= 2020 && year <= 2100 ? text : "";
  }

  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(text);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return "";
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      return "";
    }
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  // Numeric Excel serial (e.g. 46350 -> 2026-11-24). Ignore small numbers (month 1..12 or 1900 formula artifacts).
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 43831 && serial <= 73050) {
      return excelSerialToIsoDate(serial);
    }
  }
  return "";
}

function parseMonthHint(raw: string, fallbackYear: number): string {
  const text = (raw || "").trim();
  if (!text) return "";

  const iso = /^(\d{4})-(\d{2})/.exec(text);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, "0")}`;
    }
  }

  const my = /^(\d{1,2})[/-](\d{4})$/.exec(text);
  if (my) {
    const m = Number(my[1]);
    const y = Number(my[2]);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      return `${y}-${String(m).padStart(2, "0")}`;
    }
  }

  const monthOnly = /^(?:thang\s*|t)?(\d{1,2})$/i.exec(foldVi(text));
  if (monthOnly) {
    const m = Number(monthOnly[1]);
    if (m >= 1 && m <= 12) {
      return `${fallbackYear}-${String(m).padStart(2, "0")}`;
    }
  }
  return "";
}

function normalizeTestType(raw: string): { label: string; isFinal: boolean } {
  const text = (raw || "").trim();
  const f = foldVi(text);
  if (!f) return { label: "", isFinal: false };
  if (f.includes("final")) return { label: "Final Test", isFinal: true };
  if (f.includes("mid")) return { label: "Mid-term", isFinal: false };
  if (f.includes("mock")) return { label: "Mock Test", isFinal: false };
  if (f.includes("mini")) return { label: "Mini Test", isFinal: false };
  return { label: text, isFinal: false };
}

function classifyStatus(
  submittedDate: string,
  deadline: string,
  rawStatus: string,
  today: string,
): TrackingState {
  const f = foldVi(rawStatus);
  const lateToken = f.includes("tre") || f.includes("muon");
  const doneToken =
    f === "done" ||
    f.includes("dung han") ||
    f.includes("da gui") ||
    f.includes("da nhap") ||
    f.includes("hoan thanh") ||
    f.includes("xong");

  if (submittedDate) {
    if (deadline && submittedDate > deadline) return "done_late";
    if (lateToken && (!deadline || submittedDate >= deadline)) return "done_late";
    return "done_on_time";
  }
  if (lateToken) return "done_late";
  if (doneToken) return "done_on_time";
  if (deadline && today > deadline) return "overdue";
  return "pending";
}

function safeHttpsUrl(raw: string): string | null {
  const text = (raw || "").trim();
  if (!/^https:\/\/[^\s]+$/i.test(text)) return null;
  try {
    const u = new URL(text);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

type ColumnMap = {
  headerRow: number;
  month: number;
  className: number;
  testType: number;
  testDate: number;
  deadlineGv: number;
  gvDate: number;
  gvStatus: number;
  deadlineOffice: number;
  officeDate: number;
  officeStatus: number;
  parentMeeting: number;
  noteCols: number[];
  linkCol: number;
};

function detectColumns(rows: string[][]): ColumnMap | null {
  const scanLimit = Math.min(rows.length, 8);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] || [];
    const folded = row.map((cell) => foldVi(cell));
    const classIdx = folded.findIndex((c) => c === "ten lop" || c.includes("ten lop"));
    const typeIdx = folded.findIndex((c) => c.includes("loai test") || c === "loai");
    const dateIdx = folded.findIndex((c) => c.includes("ngay test"));
    if (classIdx < 0 || (typeIdx < 0 && dateIdx < 0)) continue;

    const findCol = (pred: (h: string) => boolean, fallback = -1) => {
      const idx = folded.findIndex(pred);
      return idx >= 0 ? idx : fallback;
    };

    const month = findCol((h) => h === "thang" || h.startsWith("thang "), 0);
    const deadlineGv = findCol((h) => h.includes("deadline") && h.includes("gv"), 4);
    const gvDate = findCol((h) => h.includes("ngay gv"), 5);
    const gvStatus = findCol((h) => h.includes("trang thai gv"), 6);
    const deadlineOffice = findCol((h) => h.includes("deadline") && (h.includes("office") || h.includes("vp")), 7);
    const officeDate = findCol((h) => h.includes("ngay office") || h.includes("ngay vp"), 8);
    const officeStatus = findCol((h) => h.includes("trang thai office") || h.includes("trang thai vp"), 9);
    const parentMeeting = findCol((h) => h.includes("hop ph") || h.includes("phu huynh"), -1);
    const linkCol = findCol((h) => h.includes("link de") || h === "link", -1);

    const known = new Set(
      [
        month,
        classIdx,
        typeIdx,
        dateIdx,
        deadlineGv,
        gvDate,
        gvStatus,
        deadlineOffice,
        officeDate,
        officeStatus,
        parentMeeting,
        linkCol,
      ].filter((x) => x >= 0),
    );

    const noteCols: number[] = [];
    const maxCol = Math.max(
      row.length,
      ...rows.slice(r + 1, Math.min(rows.length, r + 60)).map((x) => x.length),
    );
    for (let c = 0; c < Math.min(maxCol, 16); c++) {
      if (known.has(c)) continue;
      if (c > Math.max(officeStatus, 9)) {
        noteCols.push(c);
      }
    }

    return {
      headerRow: r,
      month,
      className: classIdx,
      testType: typeIdx >= 0 ? typeIdx : 2,
      testDate: dateIdx >= 0 ? dateIdx : 3,
      deadlineGv,
      gvDate,
      gvStatus,
      deadlineOffice,
      officeDate,
      officeStatus,
      parentMeeting,
      noteCols,
      linkCol,
    };
  }
  return null;
}

export function parseTestTrackingWorkbook(buffer: Buffer, now = new Date()): TestTrackingPayload {
  const today = bangkokToday(now);
  const currentMonth = today.slice(0, 7);
  const nextMonth = nextMonthKey(currentMonth);
  const currentYear = Number(today.slice(0, 4));

  const sheets = readXlsxWorkbook(buffer);
  const items: TestTrackingItem[] = [];
  const teacherSet = new Set<string>();
  const monthSet = new Set<string>();
  const warnings: string[] = [];

  for (const sheet of sheets) {
    const teacher = sheet.name.trim();
    if (sheet.hidden || !teacher) continue;
    if (/^mau\b/i.test(foldVi(teacher))) continue;

    const cols = detectColumns(sheet.rows);
    if (!cols) {
      warnings.push(`Không nhận dạng được tiêu đề bảng ở tab ${teacher}.`);
      continue;
    }

    let lastValidYear = currentYear;
    let lastMonthKey = "";
    let teacherHasRows = false;

    for (let r = cols.headerRow + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] || [];
      const get = (idx: number) => (idx >= 0 ? (row[idx] || "").trim() : "");

      const className = get(cols.className);
      const rawType = get(cols.testType);
      const testDate = parseSheetDate(get(cols.testDate));

      // Skip blank lines, pink month dividers, or unpopulated template rows.
      if (!className && !rawType && !testDate) continue;
      if (!className) continue;
      if (/^(thang|ten lop)\b/i.test(foldVi(className)) && !testDate && !rawType) continue;

      const { label: testType, isFinal } = normalizeTestType(rawType);
      if (!testType && !testDate) continue;

      if (testDate) lastValidYear = Number(testDate.slice(0, 4));
      const hintMonth = parseMonthHint(get(cols.month), lastValidYear);
      const monthKey = testDate ? testDate.slice(0, 7) : hintMonth || lastMonthKey;
      if (monthKey) lastMonthKey = monthKey;

      const deadlineGv = parseSheetDate(get(cols.deadlineGv)) || (testDate ? addDaysIso(testDate, 7) : "");
      const gvSubmittedDate = parseSheetDate(get(cols.gvDate));
      const gvRawStatus = get(cols.gvStatus);
      const gvState = classifyStatus(gvSubmittedDate, deadlineGv, gvRawStatus, today);

      const deadlineOffice =
        parseSheetDate(get(cols.deadlineOffice)) || (deadlineGv ? addDaysIso(deadlineGv, 3) : "");
      const officeSentDate = parseSheetDate(get(cols.officeDate));
      const officeRawStatus = get(cols.officeStatus);
      const officeState = classifyStatus(officeSentDate, deadlineOffice, officeRawStatus, today);

      // Strict business rule: ONLY Final / Final Test has a projected parent meeting (+14 days).
      let parentMeetingDate: string | null = null;
      if (isFinal) {
        const colKDate = cols.parentMeeting >= 0 ? parseSheetDate(get(cols.parentMeeting)) : "";
        parentMeetingDate = colKDate || (testDate ? addDaysIso(testDate, 14) : null);
      }

      const noteParts: string[] = [];
      let examLink: string | null = null;
      if (cols.linkCol >= 0) {
        const cellLink = sheet.links[`${r}:${cols.linkCol}`] || get(cols.linkCol);
        const safe = safeHttpsUrl(cellLink);
        if (safe) examLink = safe;
        else if (cellLink) noteParts.push(cellLink);
      }
      for (const nc of cols.noteCols) {
        const val = get(nc);
        if (!val || val === "-" || val === "—") continue;
        // Skip bogus 1900 date artifacts in extra columns.
        if (/^1900-/.test(val)) continue;
        const safe = safeHttpsUrl(val);
        if (safe && !examLink) examLink = safe;
        else noteParts.push(val);
      }

      teacherHasRows = true;
      if (monthKey) monthSet.add(monthKey);
      items.push({
        id: `${teacher}:${r + 1}`,
        teacher,
        monthKey,
        className,
        testType: testType || "Khác",
        isFinal,
        testDate,
        deadlineGv,
        gvSubmittedDate,
        gvRawStatus,
        gvState,
        deadlineOffice,
        officeSentDate,
        officeRawStatus,
        officeState,
        parentMeetingDate,
        note: noteParts.join(" · "),
        examLink,
      });
    }

    if (teacherHasRows) teacherSet.add(teacher);
  }

  items.sort((a, b) => {
    const da = a.testDate || `${a.monthKey || "9999-99"}-99`;
    const db = b.testDate || `${b.monthKey || "9999-99"}-99`;
    return da.localeCompare(db) || a.teacher.localeCompare(b.teacher, "vi") || a.className.localeCompare(b.className, "vi");
  });

  const months = [...monthSet].sort((a, b) => b.localeCompare(a));
  const teachers = [...teacherSet].sort((a, b) => a.localeCompare(b, "vi"));

  return {
    fetchedAt: now.toISOString(),
    stale: false,
    today,
    currentMonth,
    nextMonth,
    months,
    teachers,
    items,
    warnings,
  };
}

export function testTrackingSheetId(): string {
  const configured = process.env.ACADEMIC_TEST_TRACKING_SHEET_ID?.trim();
  if (configured && /^[\w-]{25,120}$/.test(configured)) return configured;
  return DEFAULT_SHEET_ID;
}

export async function loadAcademicTestTracking(force = false): Promise<TestTrackingPayload> {
  const nowMs = Date.now();
  if (!force && cache && cache.expiresAt > nowMs) {
    return cache.data;
  }

  const sheetId = testTrackingSheetId();
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;

  try {
    const res = await fetch(exportUrl, {
      method: "GET",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        "User-Agent": "WeWIN-AdminPanel/1.0",
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > MAX_XLSX_BYTES) {
      throw new Error("XLSX_TOO_LARGE");
    }
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) {
      throw new Error("SHEET_NOT_ACCESSIBLE");
    }
    const parsed = parseTestTrackingWorkbook(buf, new Date());
    cache = { expiresAt: Date.now() + CACHE_TTL_MS, data: parsed };
    return parsed;
  } catch (err) {
    if (cache) {
      return {
        ...cache.data,
        stale: true,
        warnings: [
          ...cache.data.warnings,
          "Google Sheets đang phản hồi chậm; đang hiển thị bản tải gần nhất.",
        ],
      };
    }
    throw err;
  }
}
