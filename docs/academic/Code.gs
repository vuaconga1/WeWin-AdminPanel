/** Read-only Học vụ collector. Install in a dedicated Apps Script project per branch. */
const ACA_TZ_ = 'Asia/Ho_Chi_Minh';
const ACA_SECTIONS_ = {
  attendance: ['DiemDanh', 'History-DiemDanh', 'Điểm danh'],
  daily: ['Daily data', 'History dailydata', 'Điểm theo buổi'],
  tests: ['Minitest.Mocktest', 'History-Minitest', 'Mini/Mocktest'],
  feedback: ['Feedback', '', 'Nhận xét'],
  lessons: ['Baobai', 'History-TKB', 'Báo bài'],
};

function academicPreview() {
  const cfg = acaConfig_(false);
  const classes = acaDirectory_(cfg);
  const active = classes.filter(c => c.availability === 'active');
  console.log(JSON.stringify({
    branch: cfg.branch, classes: active.length, unverified: classes.length - active.length,
    enrollments: active.reduce((sum, c) => sum + c.roster.length, 0),
    students: new Set(active.flatMap(c => c.roster.map(s => s.code))).size,
  }));
}

function batDongBoHocVu() {
  acaRequireIt_();
  academicSync();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'academicSync')) {
    ScriptApp.newTrigger('academicSync').timeBased().everyMinutes(5).create();
  }
}

function tatDongBoHocVu() {
  acaRequireIt_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'academicSync')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function acaRequireIt_() {
  if (String(Session.getEffectiveUser().getEmail()).toLowerCase() !== 'it@wewin.edu.vn')
    throw Error('Chạy bằng tài khoản IT của WeWIN.');
}

function acaConfig_(sending) {
  const props = PropertiesService.getScriptProperties();
  const get = k => String(props.getProperty('ACADEMIC_' + k) || '').trim();
  const list = k => get(k).split(/[,\s]+/).filter(Boolean);
  const id = /^[\w-]{25,100}$/;
  const branch = get('BRANCH'), master = get('MASTER_ID'), active = list('ACTIVE_FOLDER_IDS');
  const archive = list('ARCHIVE_FOLDER_IDS'), only = list('PILOT_CLASSES').map(x => x.toUpperCase());
  const url = get('SYNC_URL'), secret = get('SYNC_SECRET');
  if (!['NTL', 'XVNT'].includes(branch) || !id.test(master) || !active.length ||
      active.concat(archive).some(x => !id.test(x)) || only.some(x => !/^WW\d+$/.test(x)))
    throw Error('Kiểm tra cấu hình chi nhánh, master, thư mục và mã lớp thử.');
  if (sending && (!/^https:\/\/[a-z0-9][a-z0-9.-]+\/api\/internal\/academic\/sync$/i.test(url) || secret.length < 32))
    throw Error('Kiểm tra URL Academic và khóa đồng bộ của cơ sở.');
  return { branch, master, active, archive, only, url, secret, props };
}

function acaText_(value, max) { return String(value == null ? '' : value).trim().slice(0, max || 8000); }
function acaFold_(value) { return acaText_(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'); }
function acaDate_(value) {
  const text = acaText_(value);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const vi = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!iso && !vi) return '';
  const year = iso ? +iso[1] : +vi[3] + (vi[3].length === 2 ? 2000 : 0);
  const month = iso ? +iso[2] : +vi[2], day = iso ? +iso[3] : +vi[1];
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-') : '';
}
function acaActiveStudent_(note, start, today) {
  const n = acaFold_(note);
  if (/^(?:da nghi|nghi hoc|nghi han|ngung hoc|thoi hoc)(?:\s|$|[:.,])/.test(n)) return false;
  if (/^bao luu(?:\s|$|[:.,])/.test(n)) {
    const dates = (n.match(/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/g) || []).map(acaDate_);
    if (dates.length < 2 || !dates[0] || !dates[1] || (today >= dates[0] && today <= dates[1])) return false;
  }
  const began = acaDate_(start);
  return !began || began <= today;
}

function acaFolderFiles_(roots, tolerateDenied) {
  const files = new Map(), visited = new Set();
  function visit(folder) {
    const id = folder.getId();
    if (visited.has(id)) return;
    visited.add(id);
    if (folder.isTrashed()) return;
    const it = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
    while (it.hasNext()) {
      const f = it.next();
      if (!f.isTrashed()) files.set(f.getId(), f.getLastUpdated().getTime());
    }
    const children = folder.getFolders();
    while (children.hasNext()) visit(children.next());
  }
  for (const id of roots) {
    try { visit(DriveApp.getFolderById(id)); }
    catch (_) { if (!tolerateDenied) throw Error('IT không đọc đủ thư mục lớp Active; giữ nguyên bản trên web.'); }
  }
  return files;
}

function acaDirectory_(cfg) {
  const live = acaFolderFiles_(cfg.active, false), archived = acaFolderFiles_(cfg.archive, true);
  const sheet = SpreadsheetApp.openById(cfg.master).getSheetByName('DANH SÁCH HỌC VIÊN - LỚP HỌC');
  if (!sheet || sheet.getLastRow() < 3) throw Error('Không đọc được danh sách lớp nguồn.');
  const len = sheet.getLastRow() - 2;
  const rows = sheet.getRange(3, 1, len, 8).getDisplayValues();
  const links = sheet.getRange(3, 10, len, 1);
  const rich = links.getRichTextValues(), formulas = links.getFormulas(), linkTexts = links.getDisplayValues();
  const today = Utilities.formatDate(new Date(), ACA_TZ_, 'yyyy-MM-dd');
  const classes = [], ids = new Set(), codes = new Set();
  let current = null, stopped = false, headersSeen = 0;
  rows.forEach((row, i) => {
    if (stopped) return;
    const [a, b, info, , began, , note, id] = row.map(x => acaText_(x));
    if (!a && b.toLowerCase() === 'end' && !id) { stopped = true; return; }
    if (a && !b) {
      current = null;
      const code = (info.match(/\bWW\d{5}\b/i) || [''])[0].toUpperCase();
      if (code) headersSeen++;
      if (!code || (cfg.only.length && !cfg.only.includes(code))) return;
      const cell = rich[i][0];
      const candidate = (cell && (cell.getLinkUrl() || cell.getRuns().map(r => r.getLinkUrl()).find(Boolean))) ||
        formulas[i][0] || linkTexts[i][0];
      const profileId = (String(candidate).match(/docs\.google\.com\/spreadsheets\/d\/([\w-]{25,100})/) || [])[1];
      if (!profileId || archived.has(profileId)) return;
      if (!live.has(profileId)) {
        try {
          if (DriveApp.getFileById(profileId).getId()) return; // Readable but not in the Active tree.
        } catch (_) { /* Restricted source; retain its last verified snapshot, if any. */ }
      }
      if (codes.has(code) || ids.has(profileId)) throw Error('Có mã lớp hoặc link chính thức trùng trong master.');
      codes.add(code); ids.add(profileId);
      const tail = info.match(/\s+-\s+((?:T[2-7]|CN)\b.*)$/i);
      const withoutSchedule = tail ? info.slice(0, tail.index) : info;
      const teacher = (withoutSchedule.match(/Teacher:\s*(.*?)(?:\s*\+\s*Assistant:|$)/i) || [])[1];
      current = { profileId, code, name: acaText_(a, 160), teacher: acaText_(teacher, 160),
        schedule: acaText_(tail && tail[1], 250), availability: live.has(profileId) ? 'active' : 'unverified',
        roster: [], sourceAt: live.get(profileId) || 0, seen: new Set() };
      classes.push(current);
    } else if (current && b && id && acaActiveStudent_(note, began, today)) {
      const code = id.toUpperCase();
      if (!current.seen.has(code) && !/^#/.test(code)) {
        current.seen.add(code);
        current.roster.push({ code: acaText_(code, 50), name: acaText_(b, 160) });
      }
    }
  });
  if (!headersSeen) throw Error('Không nhận ra tiêu đề lớp trong master.');
  if (cfg.only.length && !classes.length) throw Error('Không tìm thấy mã lớp thử còn hoạt động hoặc cần xác minh.');
  return classes;
}

function academicSync() {
  acaRequireIt_();
  const cfg = acaConfig_(true), lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const started = Date.now(), classes = acaDirectory_(cfg), props = cfg.props;
    acaPush_(cfg, { kind: 'directory', observedAt: new Date().toISOString(),
      classes: classes.map(({seen, sourceAt, ...c}) => c) });
    const active = classes.filter(c => c.availability === 'active'), values = props.getProperties();
    const retained = new Set(active.map(c => c.profileId));
    Object.keys(values).filter(k => /^ACA_(?:LIVE|HIST)_/.test(k) && !retained.has(k.slice(9)))
      .forEach(k => props.deleteProperty(k));
    const current = active.map(c => {
      const checkpoint = String(values['ACA_LIVE_' + c.profileId] || '').split(':');
      return { c, last: +checkpoint[0] || 0, source: +checkpoint[1] || 0, retry: +checkpoint[2] || 0 };
    }).filter(x => started >= x.retry && (x.c.sourceAt !== x.source || started - x.last > 3600000))
      .sort((a,b) => (b.c.sourceAt > b.source) - (a.c.sourceAt > a.source) || a.last - b.last);
    let completed = 0, failed = 0;
    for (const {c, last, source} of current.slice(0, 18)) {
      if (Date.now() - started > 140000) break;
      const observedAt = new Date().toISOString();
      try {
        const records = acaReadClass_(c, false);
        const success = acaPushRecords_(cfg, observedAt, records);
        if (success) { props.setProperty('ACA_LIVE_' + c.profileId, Date.now() + ':' + c.sourceAt); completed++; }
        else { props.setProperty('ACA_LIVE_' + c.profileId, [last, source, Date.now() + 600000].join(':')); failed++; }
      } catch (_) { props.setProperty('ACA_LIVE_' + c.profileId, [last, source, Date.now() + 600000].join(':')); failed++; }
    }
    // Round robin: initial history fills in batches; later each class is rechecked daily.
    const history = active.filter(c => started - (+values['ACA_HIST_' + c.profileId] || 0) >= 86400000);
    if (history.length && Date.now() - started < 210000) {
      const pivot = (+values.ACA_HISTORY_CURSOR || 0) % active.length;
      const ordered = active.slice(pivot).concat(active.slice(0, pivot)).filter(c => history.includes(c));
      for (const c of ordered.slice(0, 2)) {
        if (Date.now() - started > 225000) break;
        props.setProperty('ACA_HISTORY_CURSOR', String(active.indexOf(c) + 1));
        const observedAt = new Date().toISOString();
        try {
          if (acaPushRecords_(cfg, observedAt, acaReadClass_(c, true))) props.setProperty('ACA_HIST_' + c.profileId, String(Date.now()));
          else failed++;
        } catch (_) { failed++; }
      }
    }
    console.log(JSON.stringify({ branch: cfg.branch, active: active.length, candidates: current.length, completed, failed }));
  } finally { lock.releaseLock(); }
}

function acaPush_(cfg, data) {
  const body = JSON.stringify(data), time = String(Math.floor(Date.now() / 1000));
  const signature = Utilities.computeHmacSha256Signature(cfg.branch + '\n' + time + '\n' + body, cfg.secret, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  const r = UrlFetchApp.fetch(cfg.url, { method: 'post', contentType: 'application/json; charset=utf-8',
    headers: { 'X-Academic-Branch': cfg.branch, 'X-Academic-Time': time, 'X-Academic-Signature': signature },
    payload: body, muteHttpExceptions: true, followRedirects: false });
  if (r.getResponseCode() !== 200) throw Error('Academic sync HTTP ' + r.getResponseCode());
  const ack = JSON.parse(r.getContentText());
  if (ack.ok !== true || ack.branch !== cfg.branch) throw Error('Không nhận được xác nhận đồng bộ.');
}

function acaPushRecords_(cfg, observedAt, records) {
  let success = true;
  for (const source of records) {
    let record = source;
    if (record.tables && Utilities.newBlob(JSON.stringify(record)).getBytes().length > 3400000) {
      record = { profileId: source.profileId, section: source.section, period: source.period, status: 'error' };
    }
    if (record.status !== 'ok') success = false;
    acaPush_(cfg, { kind: 'detail', observedAt, records: [record] });
  }
  return success;
}

function acaGrid_(sheet) {
  if (!sheet || !sheet.getLastRow() || !sheet.getLastColumn()) return [];
  return sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getDisplayValues();
}

function acaReadClass_(c, history) {
  let book;
  try { book = SpreadsheetApp.openById(c.profileId); } catch (_) {}
  const result = [];
  for (const [section, [live, archive, title]] of Object.entries(ACA_SECTIONS_)) {
    if (history && !archive) continue;
    const record = (period, status, tables) => ({ profileId: c.profileId, section, period, status, tables });
    try {
      if (!book) throw Error('Cannot read class');
      const source = book.getSheetByName(history ? archive : live);
      if (!history && !source) throw Error('Missing requested sheet');
      const grid = acaGrid_(source);
      if (!history) result.push(record('live', 'ok', acaTables_(grid, section, title)));
      else {
        const byPeriod = new Map();
        for (const block of acaHistoryBlocks_(grid, section)) {
          const tables = acaTables_(block.grid, section, title, block.period === 'legacy' ? 'split' : '');
          for (const t of tables) {
            const month = t.period || block.period;
            const {period, ...table} = t;
            if (!byPeriod.has(month)) byPeriod.set(month, []);
            byPeriod.get(month).push(table);
          }
        }
        result.push(record('legacy', 'ok', byPeriod.get('legacy') || []));
        for (const [month, tables] of byPeriod) if (month !== 'legacy') result.push(record(month, 'ok', tables));
      }
    } catch (_) { result.push(record(history ? 'legacy' : 'live', 'error')); }
  }
  return result;
}

function acaHistoryBlocks_(grid, section) {
  const blocks = [];
  let first = 0, current = 'legacy';
  grid.forEach((row, i) => {
    const text = acaFold_(row[0]);
    const iso = text.match(/^backup archive (\d{4}-(?:0[1-9]|1[0-2]))(?:\s|$)/);
    const vi = text.match(/^(?:backup\s+)?thang\s+(0?[1-9]|1[0-2])\s*[/-]\s*(\d{4})(?:\s|$)/);
    const viIso = text.match(/^thang\s+(\d{4}-(?:0[1-9]|1[0-2]))(?:\s|$)/);
    const legacyDaily = section === 'daily' && text === 'archive time' && acaFold_(grid[i+1]?.[0]) === 'source file';
    if (!iso && !vi && !viIso && !legacyDaily) return;
    if (i > first) blocks.push({ period: current, grid: grid.slice(first, i) });
    current = iso ? iso[1] : viIso ? viIso[1] : vi ? vi[2] + '-' + vi[1].padStart(2, '0') : 'legacy';
    // Mini/Mock vertical backup replaces the title row; the other backups prepend a marker.
    first = legacyDaily ? i + 4 : section === 'tests' ? i : i + 1;
  });
  if (first < grid.length) blocks.push({ period: current, grid: grid.slice(first) });
  return blocks;
}

function acaTables_(grid, section, title, legacy) {
  if (!grid.length) return [];
  const pick = (row, indices) => indices.map(i => acaText_(row?.[i]));
  const keys = ['Mã học viên', 'Họ tên'];
  const table = (name, columns, rows, period) => ({ title: acaText_(name, 160), columns, rows, period });
  const valid = row => row[0] && row[1] && !/^#/.test(row[0]) && !/^(ma hv|ma hoc vien|id)$/.test(acaFold_(row[0]));
  if (section === 'feedback') {
    const rows = grid.slice(2).map(row => pick(row, [0, 1, 7, 8])).filter(valid);
    return rows.some(r => r[2] || r[3]) ? [table(title, keys.concat(['Cần cải thiện', 'Nhận xét tổng quan']), rows)] : [];
  }
  if (section === 'tests') {
    const tests = [];
    let previous = '';
    (grid[2] || []).forEach((skill, i) => {
      if (i < 2) return;
      const label = acaText_(grid[1]?.[i], 130);
      const sk = acaText_(skill, 30);
      if (label) previous = label;
      if (!/^(?:L|R|W|S|R\s*\W\s*W|Listening|Reading|Writing|Speaking|Reading\s*&\s*Writing)$/i.test(sk)) return;
      if (!tests.length || label || (tests.at(-1).indices.length && tests.at(-1).indices.length >= 4) ||
          tests.at(-1).skills.some(x => x.toUpperCase() === sk.toUpperCase())) {
        tests.push({ title: label || previous || 'Bài ' + (tests.length + 1), indices: [], skills: [] });
      }
      tests.at(-1).indices.push(i); tests.at(-1).skills.push(sk);
    });
    return tests.flatMap(t => {
      const rows = grid.slice(3).map(row => pick(row, [0,1,...t.indices])).filter(valid);
      if (!rows.some(r => r.slice(2).some(Boolean))) return [];
      const date = acaDate_((t.title.match(/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/) || [])[0]);
      return [table(t.title, keys.concat(t.skills), rows, legacy === 'split' && date ? date.slice(0,7) : undefined)];
    });
  }
  const lessons = section === 'lessons', dates = grid[lessons ? 0 : 1] || [];
  const buckets = new Map();
  dates.forEach((value,i) => {
    const date = i >= 2 ? acaDate_(value) : '';
    if (!date) return;
    const month = legacy === 'split' ? date.slice(0, 7) : '';
    if (!buckets.has(month)) buckets.set(month, []);
    buckets.get(month).push({ i, date });
  });
  const tables = [];
  for (const [period, cols] of buckets) {
    if (lessons) {
      const labels = ['Ngày học','Nội dung buổi học','Từ vựng & ngữ pháp','Kỹ năng','Bài tập','Tài liệu','Ghi chú'];
      const rows = cols.map(({i,date}) => [acaDisplayDate_(date), ...Array.from({length:6},(_,j) => acaText_(grid[j+1]?.[i]))])
        .filter(r => r.slice(1).some(Boolean));
      if (rows.length) tables.push(table(title, labels, rows, period || undefined));
    } else for (let first = 0; first < cols.length; first += 30) {
      const part = cols.slice(first, first + 30);
      const rows = grid.slice(2).map(row => pick(row, [0,1,...part.map(c => c.i)])).filter(valid);
      if (rows.length) tables.push(table(title, keys.concat(part.map(c => acaDisplayDate_(c.date))), rows, period || undefined));
    }
  }
  return tables;
}

function acaDisplayDate_(iso) { return iso.split('-').reverse().join('/'); }
