// Only write to data cells already present in the verified template.
function cwIndex_(sheet, first) {
  const rows = sheet.getDataRange().getDisplayValues(),
    index = new Map();
  for (let i = first - 1; i < rows.length; i++) {
    const code = cwKey_(rows[i][0]);
    if (code) index.set(code, index.has(code) ? 0 : i + 1);
  }
  return { sheet, rows, index };
}
function cwTests_(book, mini) {
  const names = mini.rows[1] || [],
    cols = mini.rows[2] || [],
    tests = [];
  const uidSheet = book.getSheetByName("_Minitest_UID_Map");
  const map = uidSheet ? uidSheet.getDataRange().getDisplayValues().slice(1).reverse() : [];
  const key = (s) =>
    cwKey_(s)
      .replace(/\s/g, "")
      .replace("LISTENING", "L")
      .replace("READING", "R")
      .replace("WRITING", "W")
      .replace("SPEAKING", "S")
      .replace("R+W", "R&W");
  for (let i = 2; i < cols.length;) {
    if (!cols[i]) {
      i++;
      continue;
    }
    const skills = cols.slice(i, i + (key(cols[i + 1]) === "R&W" ? 3 : 4)).map(key);
    if (!["L,R,W,S", "L,R&W,S"].includes(skills.join(","))) {
      i++;
      continue;
    }
    const label = cwText_(names[i]) || "Mocktest " + (tests.length + 1);
    const saved = map.find(
      (r) =>
        r[0] === "Minitest.Mocktest" &&
        +r[1] === i + 1 &&
        r[2] === label.toLowerCase().replace(/\s+/g, " "),
    );
    const note = mini.sheet.getRange(2, i + 1).getNote() || "";
    const uid =
      (saved && saved[3]) ||
      (note.match(/AIFB_TEST_UID:([^\s]+)/i) || [])[1] ||
      "MTUID_" + cwNumber_([book.getId(), label, tests.length + 1].join("|"));
    cwCheck_(!tests.some((t) => t.id === uid), "Trùng mã bài kiểm tra.");
    tests.push({
      id: uid,
      label,
      skills,
      col: i + 1,
      index: tests.length + 1,
      key: "MT2_" + cwNumber_(["Minitest.Mocktest", label, tests.length + 1].join("|")),
    });
    i += skills.length;
  }
  return tests;
}
function cwNumber_(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) n = ((n << 5) - n + s.charCodeAt(i)) | 0;
  return Math.abs(n).toString(36);
}
function cwRead_(cfg, c, book, roster) {
  const att = cwIndex_(cwSheet_(book, "DiemDanh"), 3),
    daily = cwIndex_(cwSheet_(book, "Daily data"), 3),
    fb = cwIndex_(cwSheet_(book, "Feedback"), 3);
  const lesson = cwIndex_(cwSheet_(book, "Baobai"), 9),
    mini = cwIndex_(cwSheet_(book, "Minitest.Mocktest"), 4);
  const tests = cwTests_(book, mini);
  const links = fb.sheet.getRange(1, 1, fb.rows.length, 1),
    rich = links.getRichTextValues(),
    formulas = links.getFormulas();
  const members = [],
    excluded = [],
    values = {};
  const rosterNames = new Map(roster.map((r) => [cwKey_(r.code), cwKey_(r.name)]));
  cwCheck_(rosterNames.size === roster.length, "Trùng mã học viên trong danh sách lớp.");
  for (const code of new Set([...rosterNames.keys(), ...fb.index.keys(), ...att.index.keys()])) {
    if (!/^[\w-]{1,60}$/.test(code)) continue;
    const st = c.students.get(code),
      row = fb.index.get(code);
    if (
      !st ||
      !st.active ||
      !st.file ||
      !row ||
      !att.index.get(code) ||
      rosterNames.get(code) !== cwKey_(st.name) ||
      [fb, att, mini, daily].some(
        (tab) =>
          tab.index.has(code) &&
          (!tab.index.get(code) || cwKey_(tab.rows[tab.index.get(code) - 1][1]) !== cwKey_(st.name)),
      ) ||
      cwLink_(rich[row - 1][0], formulas[row - 1][0]) !== st.file
    ) {
      excluded.push(code);
      continue;
    }
    members.push(code);
    for (let j = 2; j < 9; j++)
      if (fb.rows[row - 1][j])
        values["F:" + String.fromCharCode(65 + j) + ":" + code] = fb.rows[row - 1][j];
    const m = mini.index.get(code);
    if (m)
      for (const t of tests)
        t.skills.forEach((_, j) => {
          const v = mini.rows[m - 1][t.col - 1 + j];
          if (v) values["T:" + t.id + ":" + j + ":" + code] = v;
        });
  }
  const tabs = { att, daily, lesson };
  for (const [field, tab] of Object.entries(tabs)) {
    tab.header = field === "lesson" ? 1 : 2;
    tab.dates = new Map();
    const dates = tab.sheet
      .getRange(tab.header, 1, 1, Math.max(3, tab.sheet.getLastColumn()))
      .getValues()[0];
    dates.forEach((v, i) => {
      const date = cwDate_(v);
      if (!date || i < 2) return;
      cwCheck_(!tab.dates.has(date), "Trùng ngày trên " + tab.sheet.getName());
      tab.dates.set(date, i + 1);
      const prefix = "D:" + date + ":" + field + ":";
      if (field === "lesson") {
        for (let j = 0; j < 6; j++) {
          const x = (tab.rows[j + 1] || [])[i];
          if (x) values[prefix + j] = x;
        }
      } else
        for (const code of members) {
          const row = tab.index.get(code);
          if (row && tab.rows[row - 1][i]) values[prefix + code] = tab.rows[row - 1][i];
        }
    });
  }
  const rule = att.sheet.getRange(3, 3).getDataValidation();
  let attendance = ["Đúng giờ", "Đi trễ", "Vắng"];
  if (rule && rule.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST)
    attendance = rule.getCriteriaValues()[0].map(cwText_).filter(Boolean);
  if (rule && rule.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE)
    attendance = rule.getCriteriaValues()[0].getDisplayValues().flat().map(cwText_).filter(Boolean);
  const feedback = [
    "Nghe",
    "Nói và phát âm",
    "Đọc, viết và từ vựng",
    "Bài tập về nhà",
    "Tham gia lớp học",
    "Hướng cải thiện",
    "Tổng quan",
  ].map((label, i) => cwText_((fb.rows[1] || [])[i + 2]) || label);
  const policy = JSON.parse(cfg.get("POLICY") || "{}")[c.code] || {};
  // A changed link or skill layout invalidates even a still-matching cell value.
  const identities = members
    .slice()
    .sort()
    .map((code) => [code, c.students.get(code).file, cwKey_(c.students.get(code).name)]);
  const cycle = cwHash_([
    book.getId(),
    c.name,
    cwDay_().slice(0, 7),
    policy,
    identities,
    tests.map((t) => [t.id, t.label, t.skills, t.col]),
    ["History-Minitest", "History dailydata", "History-DiemDanh", "History-TKB"].map((n) => {
      const sh = book.getSheetByName(n);
      return sh && sh.getLastRow();
    }),
  ]);
  const board = {
    cycle,
    tests: tests.map(({ id, label, skills }) => ({ id, label, skills })),
    feedback,
    attendance,
    members,
    excluded,
    values,
    dailyRequired: policy.dailyRequired === true,
    zalo: policy.zalo == null ? /KIDS|STARTERS|MOVERS|FLYERS|TUTOR/i.test(c.name) : !!policy.zalo,
  };
  return { board, tests, fb, mini, tabs, policy };
}
function cwOpenCell_(cell, base) {
  cwCheck_(
    cell.canEdit() && !cell.getFormula() && cell.getDisplayValue() === base,
    "Ô bị khóa, có công thức hoặc vừa thay đổi.",
  );
}
function cwArchivedDate_(book, field, id) {
  const name = { att: "History-DiemDanh", daily: "History dailydata", lesson: "History-TKB" }[field];
  const sheet = name && book.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 1) return false;
  return sheet
    .getDataRange()
    .getValues()
    .some((row) => row.slice(field === "lesson" ? 0 : 2).some((cell) => cwDate_(cell) === id));
}
function cwWrite_(book, state, job) {
  const { board, tests, fb, mini, tabs } = state;
  cwCheck_(board.cycle === job.payload.cycle, "Kỳ dữ liệu đã thay đổi.");
  const headers = new Map(),
    writes = [];
  for (const [k, p] of Object.entries(job.patches)) {
    const parts = k.split(":"),
      kind = parts[0],
      id = parts[1],
      field = parts[2],
      code = parts.at(-1);
    cwCheck_(p.cycle === board.cycle, "Nháp khác kỳ.");
    const current = board.values[k] || "";
    if (current === p.value) continue;
    cwCheck_(current === p.base && !/^\s*=/.test(p.value), "Sheet đã thay đổi, cần đối chiếu.");
    let tab, row, col;
    if (kind === "D") {
      tab = tabs[field];
      cwCheck_(tab && p.unit === "D:" + id && PROFILE_SEND_day_(id) === id, "Sai ngày học.");
      if (field === "att")
        cwCheck_(!p.value || board.attendance.includes(p.value), "Trạng thái điểm danh đã thay đổi.");
      row = field === "lesson" ? 2 + Number(code) : tab.index.get(code);
      col = tab.dates.get(id);
      if (!col) {
        const name = field + ":" + id;
        if (!headers.has(name)) {
          cwCheck_(
            id.slice(0, 7) === cwDay_().slice(0, 7) && !cwArchivedDate_(book, field, id),
            "Ngày đã lưu trữ hoặc khác tháng hiện tại. Kiểm tra trên Google Sheets.",
          );
          const max = Math.min(tab.sheet.getMaxColumns(), 32);
          let found = 0;
          for (let j = 3; j <= max; j++) {
            if (
              !tab.rows[tab.header - 1][j - 1] &&
              !Array.from(headers.values()).some((h) => h.tab === tab && h.col === j) &&
              !tab.rows.slice(tab.header, field === "lesson" ? 7 : undefined).some((r) => r[j - 1])
            ) {
              found = j;
              break;
            }
          }
          cwCheck_(found, "Không còn cột ngày trống. Kiểm tra backup.");
          const cell = tab.sheet.getRange(tab.header, found);
          cwOpenCell_(cell, "");
          headers.set(name, { tab, col: found, cell, id });
        }
        col = headers.get(name).col;
      }
    } else if (kind === "F") {
      cwCheck_(/^[C-I]$/.test(id), "Sai tiêu chí.");
      tab = fb;
      row = fb.index.get(code);
      col = id.charCodeAt(0) - 64;
    } else {
      const t = tests.find((x) => x.id === id);
      cwCheck_(kind === "T" && t && t.skills[Number(field)], "Bài đã thay đổi.");
      tab = mini;
      row = mini.index.get(code);
      col = t.col + Number(field);
    }
    cwCheck_(
      row && col && (field === "lesson" ? row >= 2 && row <= 7 : board.members.includes(code)),
      "Không xác minh được mã học viên.",
    );
    const cell = tab.sheet.getRange(row, col);
    cwOpenCell_(cell, p.base);
    writes.push({ cell, tab, row, col, code, p, field });
  }
  for (const h of headers.values()) {
    cwOpenCell_(h.cell, "");
    // Write a real date for the existing attendance and backup jobs; retain template formatting.
    h.cell.setValue(new Date(h.id + "T00:00:00+07:00"));
  }
  for (const { cell, tab, row, col, code, p, field } of writes) {
    if (field !== "lesson")
      cwCheck_(cwKey_(tab.sheet.getRange(row, 1).getDisplayValue()) === code, "Vị trí học viên đã đổi.");
    if (tab.header)
      cwCheck_(
        cwDate_(tab.sheet.getRange(tab.header, col).getValue()) === p.unit.slice(2),
        "Ngày đã thay đổi.",
      );
    cwOpenCell_(cell, p.base);
    cell.setValue(cwLiteral_(p.value));
  }
}
