// Đồng bộ bảng "Biểu mẫu nghỉ phép" từ file "Thông tin nhân sự" (email IT) sang WeWIN Admin Panel.
// Chỉ đọc Sheet, bỏ qua các cột bị ẩn và ẩn hoàn toàn cột Địa chỉ email trước khi gửi.
const LEAVE_DEFAULT_BOOK_ID = '1Ag2xd55ppx3lBhkAg2wPOGVxfs6whJu7uhzb6Dh2X7w';
const LEAVE_DEFAULT_TAB_NAME = 'Biểu mẫu nghỉ phép';
const LEAVE_DEFAULT_GID = 694261971;

function batDongBoLichNghi() {
  const cfg = PropertiesService.getScriptProperties().getProperties();
  const expectedEmail = String(cfg.LEAVE_OPERATOR_EMAIL || '').trim().toLowerCase();
  const activeEmail = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (expectedEmail && (!activeEmail || activeEmail !== expectedEmail)) {
    throw Error('Mở trình chỉnh sửa bằng đúng tài khoản đặt trong LEAVE_OPERATOR_EMAIL.');
  }
  if (!dongBoLichNghi_()) throw Error('Đang có lượt đồng bộ khác chạy song song.');
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(function (t) { return t.getHandlerFunction() === 'dongBoLichNghi_'; })) {
    ScriptApp.newTrigger('dongBoLichNghi_').timeBased().everyMinutes(15).create();
  }
  const activeBook = SpreadsheetApp.getActiveSpreadsheet();
  if (
    activeBook &&
    !triggers.some(function (t) {
      return t.getHandlerFunction() === 'dongBoLichNghi_' && t.getEventType() === ScriptApp.EventType.ON_FORM_SUBMIT;
    })
  ) {
    ScriptApp.newTrigger('dongBoLichNghi_').forSpreadsheet(activeBook).onFormSubmit().create();
  }
}

function tatDongBoLichNghi() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dongBoLichNghi_') ScriptApp.deleteTrigger(t);
  });
  console.log('Đã tắt toàn bộ trigger đồng bộ Lịch nghỉ.');
}

function xemTruocLichNghi() {
  const payload = docBangLichNghi_();
  console.log(
    JSON.stringify({
      sheetName: payload.sheetName,
      columns: payload.headers,
      rowCount: payload.rows.length,
      sampleFirstRow: payload.rows[0] || null,
      sampleLastRow: payload.rows.length ? payload.rows[payload.rows.length - 1] : null,
    }),
  );
}

function dongBoLichNghi_() {
  const cfg = PropertiesService.getScriptProperties().getProperties();
  const url = String(cfg.LEAVE_SYNC_URL || '').trim();
  const secret = String(cfg.LEAVE_SYNC_SECRET || '');
  if (!/^https:\/\/[\w.-]+\/api\/internal\/leave-schedule\/sync$/.test(url) || secret.length < 32) {
    throw Error('Kiểm tra LEAVE_SYNC_URL và LEAVE_SYNC_SECRET (tối thiểu 32 ký tự).');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2000)) return false;
  try {
    const payload = docBangLichNghi_();
    const body = JSON.stringify(payload);
    const stamp = String(Math.floor(Date.now() / 1000));
    const signature = Utilities.computeHmacSha256Signature(
      stamp + '\n' + body,
      secret,
      Utilities.Charset.UTF_8,
    )
      .map(function (b) {
        return ('0' + (b & 255).toString(16)).slice(-2);
      })
      .join('');
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json; charset=utf-8',
      headers: { 'X-Leave-Time': stamp, 'X-Leave-Signature': signature },
      payload: body,
      muteHttpExceptions: true,
      followRedirects: false,
    });
    if (res.getResponseCode() !== 200) {
      throw Error('Admin Panel trả HTTP ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
    }
    var ack;
    try {
      ack = JSON.parse(res.getContentText());
    } catch (_) {}
    if (!ack || ack.ok !== true) throw Error('Admin Panel chưa xác nhận đồng bộ lịch nghỉ.');
    console.log('Đã đồng bộ ' + payload.rows.length + ' dòng (' + payload.headers.length + ' cột) từ ' + payload.sheetName);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function docBangLichNghi_() {
  const cfg = PropertiesService.getScriptProperties().getProperties();
  const bookId = String(cfg.LEAVE_SHEET_ID || LEAVE_DEFAULT_BOOK_ID).trim();
  const tabName = String(cfg.LEAVE_TAB_NAME || LEAVE_DEFAULT_TAB_NAME).trim();
  const book = SpreadsheetApp.openById(bookId);
  var sheet = book.getSheetByName(tabName);
  if (!sheet) {
    sheet = book.getSheets().filter(function (s) {
      return s.getSheetId() === LEAVE_DEFAULT_GID;
    })[0];
  }
  if (!sheet) throw Error('Không tìm thấy tab "' + tabName + '" trong file Thông tin nhân sự.');

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) {
    return { asOf: new Date().toISOString(), sheetName: sheet.getName(), headers: [], rows: [] };
  }

  const values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const rawHeaders = values[0] || [];
  const keepCols = [];
  const headers = [];

  for (var c = 0; c < rawHeaders.length; c++) {
    var title = String(rawHeaders[c] || '').trim();
    if (!title) continue;
    if (sheet.isColumnHiddenByUser(c + 1)) continue;
    // Luôn bỏ cột Địa chỉ email theo chính sách bảo mật nội bộ.
    if (/\be-?mail\b/i.test(title) || /địa\s*chỉ\s*email/i.test(title)) continue;
    keepCols.push(c);
    headers.push(title);
  }
  if (!headers.length) throw Error('Không tìm thấy cột dữ liệu hợp lệ ở dòng 1.');

  const rows = [];
  for (var r = 1; r < values.length; r++) {
    var src = values[r];
    var picked = keepCols.map(function (idx) {
      return String(src[idx] || '').trim();
    });
    if (picked.every(function (v) { return !v; })) continue;
    rows.push(picked);
  }

  return {
    asOf: new Date().toISOString(),
    sheetName: sheet.getName(),
    headers: headers,
    rows: rows,
  };
}
