const WORK_SCHEDULE_BOOK = '14hNfPpZv3xcQKvA7L8avMbcTNwPGWa6MEgTRKJoRJy8';
const WORK_SCHEDULE_ZONE = 'Asia/Bangkok';
// Same alternate history layout as sendCompanyWorkingScheduleSummary.
const WORK_SCHEDULE_ALT = new Set([
  'WE2025-000016', 'WE2025-000051', 'WE2025-000012',
  'WE2025-000017', 'WE2025-000073', 'WE2026-000015',
]);

function batDongBoLichNhanVien() {
  const cfg = PropertiesService.getScriptProperties().getProperties();
  const email = Session.getActiveUser().getEmail().trim().toLowerCase();
  if (!email || email !== String(cfg.WORK_SCHEDULE_OPERATOR_EMAIL || '').trim().toLowerCase()) {
    throw Error('Mở trình chỉnh sửa bằng tài khoản được đặt trong WORK_SCHEDULE_OPERATOR_EMAIL.');
  }
  if (!dongBoLichNhanVien_()) throw Error('Đang có lượt đồng bộ khác.');
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'dongBoLichNhanVien_')) {
    ScriptApp.newTrigger('dongBoLichNhanVien_').timeBased().everyHours(1).create();
  }
}

function dongBoLichNhanVien_() {
  const cfg = PropertiesService.getScriptProperties().getProperties();
  const url = String(cfg.WORK_SCHEDULE_SYNC_URL || '').trim();
  const secret = cfg.WORK_SCHEDULE_SYNC_SECRET || '';
  if (!/^https:\/\/admin\.wewin\.edu\.vn\/api\/internal\/working-schedule\/sync$/.test(url) || secret.length < 32) {
    throw Error('Kiểm tra WORK_SCHEDULE_SYNC_URL và WORK_SCHEDULE_SYNC_SECRET.');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return false;
  try {
    const payload = buildWorkingSchedule_();
    const keys = Object.keys(payload.weeks);
    const { weeks, ...metadata } = payload;
    for (let start = 0; start < keys.length; start += 8) {
      const data = Object.fromEntries(keys.slice(start, start + 8).map(k => [k, weeks[k]]));
      const body = JSON.stringify({ ...metadata, weeks:data });
      const stamp = String(Math.floor(Date.now() / 1000));
      const signature = Utilities.computeHmacSha256Signature(
        stamp + '\n' + body, secret, Utilities.Charset.UTF_8
      ).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
      const res = UrlFetchApp.fetch(url, {
        method:'post', contentType:'application/json; charset=utf-8',
        headers:{'X-Schedule-Time':stamp, 'X-Schedule-Signature':signature},
        payload:body, muteHttpExceptions:true, followRedirects:false,
      });
      if (res.getResponseCode() !== 200) throw Error('Web admin trả HTTP ' + res.getResponseCode());
      let ack;
      try { ack = JSON.parse(res.getContentText()); } catch (_) {}
      if (!ack || ack.ok !== true) throw Error('Web admin chưa xác nhận lô dữ liệu lịch.');
    }
    console.log('Đã đồng bộ ' + payload.count + ' nhân viên và ' + keys.length + ' tuần từ Google Sheets.');
    return true;
  } finally {
    lock.releaseLock();
  }
}

function workScheduleSheetId_(cell, formula, value) {
  const link = cell && cell.getLinkUrl();
  const literal = /^=HYPERLINK\(\s*"([^"]+)"/i.exec(String(formula || ''));
  for (const raw of [link, literal && literal[1], value]) {
    const match = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?=[\/?#]|$)/.exec(String(raw || '').trim());
    if (match) return match[1];
  }
  return '';
}

function buildWorkingSchedule_() {
  const asOf = new Date();
  const book = SpreadsheetApp.openById(WORK_SCHEDULE_BOOK);
  const roster = book.getSheetByName('Dashboard_Working_Hours');
  const directory = book.getSheetByName('Dashboard_Weekly_Report');
  if (!roster || !directory || roster.getLastRow() < 4) throw Error('Thiếu bảng danh sách nhân viên.');
  const sourceRows = roster.getRange(4, 2, roster.getLastRow() - 3, 3).getDisplayValues();
  const links = roster.getRange(4, 4, sourceRows.length, 1);
  const rich = links.getRichTextValues(), formulas = links.getFormulas();
  const supplemental = new Map();
  const directorySize = directory.getLastRow() - 3;
  if (directorySize > 0) {
    const items = directory.getRange(4, 1, directorySize, 11).getValues();
    const range = directory.getRange(4, 10, directorySize, 1);
    const rt = range.getRichTextValues(), fs = range.getFormulas();
    items.forEach((r, i) => {
      const id = String(r[0] || '').trim();
      if (!id) return;
      // FILTER may expose the label “Link” without the original hyperlink.
      const entry = { file:workScheduleSheetId_(rt[i][0], fs[i][0], r[9]), team:String(r[10] || '').trim() };
      if (!supplemental.has(id)) supplemental.set(id, entry);
      else if (supplemental.get(id)?.file !== entry.file) supplemental.set(id, null);
    });
  }

  const peopleById = new Map();
  sourceRows.forEach(([id, name, label], i) => {
    id = id.trim();
    if (!id) return;
    const extra = supplemental.get(id);
    const file = workScheduleSheetId_(rich[i][0], formulas[i][0], label) || (label.trim() && extra?.file) || '';
    const prior = peopleById.get(id);
    if (!prior) peopleById.set(id, {id, name:name.trim(), team:extra?.team || '', file, conflict:false});
    else if (prior.file !== file) prior.conflict = true;
  });
  if (!peopleById.size) throw Error('Dashboard_Working_Hours chưa có ID nhân viên.');

  const today = new Date(Utilities.formatDate(asOf, WORK_SCHEDULE_ZONE, 'yyyy-MM-dd') + 'T00:00:00Z');
  const monday = new Date(today);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekOffsets = [1, 0, -1, -2, -3, -4, -5, -6, -7, -8];
  const onlyWeeks = new Set(weekOffsets.map(offset => workScheduleOffset_(monday, offset * 7)));
  const keys = new Set(onlyWeeks);
  const nextMonday = workScheduleOffset_(monday, 7);
  const people = [];
  for (const person of peopleById.values()) {
    const info = {id:person.id, name:person.name, team:person.team, status:'not_submitted', entries:new Map()};
    people.push(info);
    if (person.conflict) { info.status = 'report_mismatch'; continue; }
    if (!person.file) { info.status = 'missing_link'; continue; }
    try {
      const report = SpreadsheetApp.openById(person.file);
      const profile = report.getSheetByName('Hồ sơ');
      const owner = String(profile ? profile.getRange('D7').getDisplayValue() : '').trim();
      if (owner !== person.id) { info.status = 'report_mismatch'; continue; }
      const history = report.getSheetByName('Lịch sử gửi báo cáo');
      if (!history) { info.status = 'missing_history'; continue; }
      const lastRow = history.getLastRow();
      if (!lastRow) continue;
      const startColumn = WORK_SCHEDULE_ALT.has(person.id) ? 10 : 1;
      const values = history.getRange(1, startColumn, lastRow, 7).getDisplayValues();
      info.entries = readWorkingScheduleHistory_(values);
      for (const week of info.entries.keys()) {
        if (week <= nextMonday) keys.add(week);
      }
    } catch (_) {
      info.status = 'unreadable';
    }
  }

  const weeks = {};
  for (const week of [...keys].sort().reverse()) {
    // For older weeks, leave stored snapshots intact if no source still has a submission.
    if (!onlyWeeks.has(week) && !people.some(p => p.entries.get(week)?.status === 'submitted')) continue;
    weeks[week] = people.map(({ id, name, team, status, entries }) => {
      const item = entries.get(week);
      return { id, name, team, status:item?.status || status, days:item?.days || null, totalHours:item?.totalHours ?? null };
    });
  }
  return { asOf:asOf.toISOString(), currentWeek:workScheduleOffset_(monday, 0), count:people.length, weeks };
}

function workScheduleOffset_(day, addDays) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + addDays);
  return date.toISOString().slice(0, 10);
}

function workScheduleDate_(raw) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const date = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return date.getUTCFullYear() === +m[3] && date.getUTCMonth() + 1 === +m[2] && date.getUTCDate() === +m[1] ? date : null;
}

function readWorkingScheduleHistory_(values) {
  const entries = new Map();
  for (let i = 0; i < values.length; i++) {
    const m = /Đăng ký lịch làm việc ngày\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+đến\s+(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(values[i][0]);
    if (!m) continue;
    const start = workScheduleDate_(m[1]), end = workScheduleDate_(m[2]);
    if (!start || !end || start.getUTCDay() !== 1 || workScheduleOffset_(start, 6) !== workScheduleOffset_(end, 0)) continue;
    const week = workScheduleOffset_(start, 0);
    // Match workingHourEmail.js: two rows from the title to the first day.
    const block = values.slice(i + 2, i + 9);
    const blankOrDate = (v, day) => {
      const date = workScheduleDate_(v);
      return date ? workScheduleOffset_(date, 0) === workScheduleOffset_(start, day) : !v || !/\d/.test(v);
    };
    const visibleHours = v => /^(?:\d+(?:[.,]\d+)?|)$/.test(String(v || '').trim());
    const valid = block.length === 7 && block.some(r => r.some(v => String(v || '').trim())) &&
      block.every((r, day) => blankOrDate(r[0], day) && visibleHours(r[6]) &&
        r.slice(2, 6).every(t => !t || /^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(t.trim())));
    if (!valid) {
      if (!entries.has(week)) entries.set(week, {status:'invalid_history'});
      continue;
    }
    let totalHours = 0;
    const days = block.map(r => {
      const hours = Number(String(r[6] || '').trim().replace(',', '.'));
      totalHours += hours;
      const shifts = [];
      for (let ca = 0; ca < 2; ca++) {
        const from = r[2 + ca * 2].trim(), to = r[3 + ca * 2].trim();
        if ([from, to].every(t => !t || /^0?0:00(?::00)?$/.test(t))) continue;
        shifts.push({ca:ca + 1, from, to});
      }
      return {hours, shifts};
    });
    // Keep the last valid block when the same week's history was appended again.
    entries.set(week, {status:'submitted', totalHours:Math.round(totalHours * 100) / 100, days});
  }
  return entries;
}
