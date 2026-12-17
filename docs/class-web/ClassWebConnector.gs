/** Standalone Apps Script. Do not install in an existing Sheet-bound project. */
const CW_TZ = "Asia/Ho_Chi_Minh";
function cwCheck_(ok, reason) {
  if (!ok) throw new Error("CW: " + reason);
}
function cwText_(s) {
  return String(s == null ? "" : s)
    .normalize("NFC")
    .trim();
}
function cwKey_(s) {
  return cwText_(s).replace(/\s+/g, " ").toUpperCase();
}
function cwDay_(d) {
  return Utilities.formatDate(d || new Date(), CW_TZ, "yyyy-MM-dd");
}
function cwDate_(v) {
  if (v instanceof Date) return cwDay_(v);
  const s = cwText_(v),
    m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  const d = m
    ? (m[3].length === 2 ? "20" : "") + m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0")
    : s;
  return /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
    ? d
    : "";
}
function cwHex_(a) {
  return a.map((x) => ("0" + ((x + 256) % 256).toString(16)).slice(-2)).join("");
}
function cwHash_(x) {
  return cwHex_(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(x), Utilities.Charset.UTF_8),
  );
}
function cwConfig_() {
  cwCheck_(
    Session.getEffectiveUser().getEmail().toLowerCase() === "wewineduca@gmail.com",
    "Chỉ tài khoản wewineduca@gmail.com chạy Connector.",
  );
  const p = PropertiesService.getScriptProperties(),
    get = (k) => cwText_(p.getProperty("CLASS_WEB_" + k)),
    list = (k) =>
      get(k)
        .split(/[,\s]+/)
        .filter(Boolean);
  const branch = get("BRANCH"),
    mode = get("MODE") || "READ_ONLY";
  cwCheck_(
    ["NTL", "XVNT"].includes(branch) && ["READ_ONLY", "WRITE", "SEND"].includes(mode),
    "Kiểm tra chi nhánh và chế độ.",
  );
  cwCheck_(
    get("SECRET").length >= 32 && /^https:\/\/[\w.-]+\/api\/internal\/class-web$/.test(get("API_URL")),
    "Kiểm tra API và khóa.",
  );
  cwCheck_(
    get("MASTER_ID") && list("ACTIVE_FOLDER_IDS").length && list("ARCHIVE_FOLDER_IDS").length,
    "Chưa khai báo master và thư mục.",
  );
  const columns = JSON.parse(get("STAFF_COLUMNS") || "{}");
  cwCheck_(
    Object.keys(columns).length &&
      Object.entries(columns).every(
        ([role, n]) => ["GV1", "GV2", "TA"].includes(role) && Number.isInteger(n) && n >= 3 && n <= 30,
      ),
    "Cần xác nhận cột GV/TA.",
  );
  const pilot = list("PILOT_CLASSES");
  cwCheck_(pilot.length && pilot.every((x) => /^WW\d+$/.test(x) || x === "ALL"), "Cần khai báo lớp thử.");
  return { branch, mode, get, list, pilot, columns };
}
function cwCall_(cfg, op, body) {
  const time = String(Math.floor(Date.now() / 1000)),
    nonce = Utilities.getUuid(),
    raw = JSON.stringify(body);
  const signature = cwHex_(
    Utilities.computeHmacSha256Signature(
      [cfg.branch, op, time, nonce, raw].join("\n"),
      cfg.get("SECRET"),
      Utilities.Charset.UTF_8,
    ),
  );
  const r = UrlFetchApp.fetch(cfg.get("API_URL") + "/" + op, {
    method: "post",
    contentType: "application/json",
    payload: raw,
    followRedirects: false,
    muteHttpExceptions: true,
    headers: {
      "X-Class-Branch": cfg.branch,
      "X-Class-Time": time,
      "X-Class-Nonce": nonce,
      "X-Class-Signature": signature,
    },
  });
  cwCheck_(r.getResponseCode() === 200, "API " + op + " HTTP " + r.getResponseCode());
  return JSON.parse(r.getContentText());
}
function cwSheet_(book, name) {
  const sheet = book.getSheetByName(name);
  cwCheck_(sheet, "Thiếu tab " + name);
  return sheet;
}
function cwLink_(rich, formula) {
  const url =
    rich &&
    (rich.getLinkUrl() ||
      rich
        .getRuns()
        .map((r) => r.getLinkUrl())
        .find(Boolean));
  return (
    (String(url || formula || "").match(/docs\.google\.com\/spreadsheets\/d\/([\w-]{25,100})/) ||
      [])[1] || ""
  );
}
function cwDirectory_(cfg) {
  const master = SpreadsheetApp.openById(cfg.get("MASTER_ID"));
  const classes = cwSheet_(master, cfg.get("LIST_SHEET") || (cfg.branch === "NTL" ? "ClassList" : "CL"));
  const start = Number(cfg.get("LIST_START") || 13);
  const lookup = new Map();
  classes
    .getRange(start, 1, classes.getLastRow() - start + 1, Math.max(...Object.values(cfg.columns)))
    .getDisplayValues()
    .forEach((row) => {
      const code = cwKey_(row[0]);
      if (!/^WW\d+$/.test(code)) return;
      cwCheck_(!lookup.has(code), "Trùng mã lớp trong danh sách phân công.");
      const staff = Object.entries(cfg.columns).flatMap(([role, n]) =>
        cwText_(row[n - 1])
          .split(/[\n;+]/)
          .map(cwText_)
          .filter(Boolean)
          .map((name) => ({ name, role })),
      );
      lookup.set(code, { staff, name: cwKey_(row[1]) });
    });
  const src = cwSheet_(master, "DANH SÁCH HỌC VIÊN - LỚP HỌC"),
    n = src.getLastRow() - 2;
  const rows = src.getRange(3, 1, n, 8).getDisplayValues(),
    refs = src.getRange(3, 10, n, 1);
  const links = refs.getRichTextValues(),
    formulas = refs.getFormulas();
  const result = new Map();
  let current;
  for (const [i, row] of rows.entries()) {
    const [a, b, info, , start, , note, id] = row.map(cwText_);
    if (!a && !id && b.toLowerCase() === "end") break;
    if (a && !b) {
      current = null;
      const code = (info.match(/\bWW\d+\b/i) || [""])[0].toUpperCase(),
        c = lookup.get(code);
      if (!c || (!cfg.pilot.includes("ALL") && !cfg.pilot.includes(code))) continue;
      const profileId = cwLink_(links[i][0], formulas[i][0]);
      if (!profileId || cwKey_(a) !== c.name) continue;
      cwCheck_(!result.has(code), "Trùng mã lớp trên master.");
      current = { code, profileId, staff: c.staff, name: a, students: new Map() };
      result.set(code, current);
    } else if (current && id && b) {
      const code = cwKey_(id);
      const active = cwEnrolled_(note, start, cwDay_());
      const unique = !current.students.has(code);
      current.students.set(code, {
        id,
        name: b,
        start: cwDate_(start),
        note,
        active: active && unique,
        file: cwLink_(links[i][0], formulas[i][0]),
      });
    }
  }
  return result;
}
function cwEnrolled_(note, start, day) {
  const n = cwKey_(note)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/Đ/g, "D");
  if (/^(DA NGHI|NGHI HOC|NGHI HAN|NGUNG HOC|THOI HOC)(?:\s|$|[:.,])/.test(n)) return false;
  if (/^BAO LU(U)?(?:\s|$|[:.,])/.test(n)) {
    const dates = (n.match(/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g) || []).map(cwDate_);
    if (
      dates.length < 2 ||
      !dates[0] ||
      !dates[1] ||
      dates[1] < dates[0] ||
      (day >= dates[0] && day <= dates[1])
    )
      return false;
  }
  return !start || (!!cwDate_(start) && cwDate_(start) <= day);
}
function cwActive_(cfg, id) {
  const f = DriveApp.getFileById(id);
  cwCheck_(!f.isTrashed(), "File đã vào thùng rác.");
  let next = f.getParents(),
    active = false;
  for (let i = 0; next.hasNext() && i < 20; i++) {
    const parent = next.next(),
      key = parent.getId();
    cwCheck_(
      !next.hasNext() && !parent.isTrashed() && !cfg.list("ARCHIVE_FOLDER_IDS").includes(key),
      "Không xác minh được thư mục Active.",
    );
    if (cfg.list("ACTIVE_FOLDER_IDS").includes(key)) active = true;
    next = parent.getParents();
  }
  cwCheck_(active && !next.hasNext(), "Không còn thuộc Active.");
}
function cwActiveDirectory_(cfg, list) {
  const classes = [];
  for (const { code, staff, profileId } of list.values()) {
    try {
      cwActive_(cfg, profileId);
      classes.push({ code, staff, profileId });
    } catch (_) {
      // Omission from a complete sync revokes access, even if ACA still lists the class.
      console.warn("Không xác minh được thư mục lớp " + code);
    }
  }
  return classes;
}
function cwValidate_(cfg, job) {
  const c = cwDirectory_(cfg).get(job.code);
  const assignments = (staff) =>
    staff
      .map((s) => s.role + ":" + cwKey_(s.name))
      .sort()
      .join("|");
  cwCheck_(
    c && c.profileId === job.profileId && assignments(c.staff) === assignments(job.staff),
    "Phân công hoặc file lớp đã đổi.",
  );
  for (const actor of job.actors)
    cwCheck_(
      actor.manager ||
        c.staff.some((s) => actor.roles.includes(s.role) && cwKey_(s.name) === cwKey_(actor.name)),
      "Phân công không còn hiệu lực.",
    );
  cwActive_(cfg, c.profileId);
  const book = SpreadsheetApp.openById(c.profileId);
  cwCheck_(
    book
      .getName()
      .toUpperCase()
      .endsWith("__CLASS__" + job.code),
    "Mã file lớp không khớp.",
  );
  return { c, book };
}
function classWebPreview() {
  const cfg = cwConfig_(),
    list = cwDirectory_(cfg);
  for (const item of list.values()) cwActive_(cfg, item.profileId);
  console.log(
    JSON.stringify({
      branch: cfg.branch,
      mode: cfg.mode,
      classes: list.size,
      withStaff: [...list.values()].filter((c) => c.staff.length).length,
    }),
  );
}
function classWebInstall() {
  const cfg = cwConfig_();
  cwCheck_(cfg.mode === "READ_ONLY", "Cài đặt ở READ_ONLY trước.");
  classWebPreview();
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "classWebTick"))
    ScriptApp.newTrigger("classWebTick").timeBased().everyMinutes(1).create();
}
function classWebStop() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "classWebTick")
    .forEach((t) => ScriptApp.deleteTrigger(t));
}
function classWebTick() {
  const cfg = cwConfig_(),
    lock = LockService.getScriptLock();
  if (!lock.tryLock(300)) return;
  try {
    const start = Date.now(),
      props = PropertiesService.getScriptProperties();
    if (
      start - Number(props.getProperty("CW_LAST_SYNC") || 0) >= 270000 ||
      props.getProperty("CW_LAST_MODE") !== cfg.mode
    ) {
      const list = cwDirectory_(cfg);
      const classes = cwActiveDirectory_(cfg, list);
      cwCall_(cfg, "sync", { at: start, classes, mode: cfg.mode });
      props.setProperties({ CW_LAST_SYNC: String(start), CW_LAST_MODE: cfg.mode });
    }
    for (let i = 0; i < 10 && Date.now() - start < 170000; i++) {
      const job = cwCall_(cfg, "claim", { mode: cfg.mode });
      if (!job.job) break;
      const result = { job: job.job, lease: job.lease };
      try {
        result.invalidAssignment = true;
        const { c, book } = cwValidate_(cfg, job);
        delete result.invalidAssignment;
        if (job.kind === "VERIFY") cwVerify_(cfg, job, result);
        else {
          const state = cwRead_(cfg, c, book, job.roster);
          result.board = state.board;
          if (job.kind === "WRITE") {
            cwCheck_(cfg.mode !== "READ_ONLY", "Chưa bật ghi.");
            cwWrite_(book, state, job);
            SpreadsheetApp.flush();
            result.board = cwRead_(cfg, c, book, job.roster).board;
          } else if (job.kind === "PUBLISH") {
            cwCheck_(cfg.mode === "SEND", "Chưa bật gửi.");
            cwPublish_(cfg, c, book, state, job, result, start);
          } else cwCheck_(job.kind === "READ", "Sai tác vụ.");
        }
      } catch (e) {
        result.error = String(e.message || "").startsWith("CW: ")
          ? e.message.slice(4, 290)
          : "Không xử lý được lớp. IT kiểm tra kết nối, mẫu và quyền.";
      }
      cwCall_(cfg, "result", result);
      if (result.error) break;
    }
  } finally {
    lock.releaseLock();
  }
}
