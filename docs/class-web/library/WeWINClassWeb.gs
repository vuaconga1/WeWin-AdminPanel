// Add as ONE separate file in WeWINLIB. No top-level side effects, menu or trigger.
// Only the web adapter may release a previously reviewed subset, never an entire live roster.
function WW_cwRequire_(ok, reason) {
  if (!ok) throw new Error("CW: " + reason);
}
function WW_cwAccount_() {
  WW_cwRequire_(Session.getEffectiveUser().getEmail().toLowerCase() === "it@wewin.edu.vn",
    "Sai tài khoản vận hành Class Web.");
}
function WW_classWebStatus() {
  WW_cwAccount_();
  const cfg = WW_getPortalMysqlSyncConfig_();
  return {
    version: 1,
    portalReady: !!(cfg.enabled && /^https:\/\/[\w.-]+\/api\/index\.php$/.test(cfg.url) && cfg.secret.length >= 32),
    attendanceId: WW_DAILY_BUNDLE_CFG.ATTENDANCE_REPORT_SPREADSHEET_ID,
    finalTemplate: WW_FINAL_REVIEW_CFG.FINAL_TEMPLATE_ID,
  };
}
function WW_cwBook_(id, code, branch) {
  WW_cwAccount_();
  const ss = SpreadsheetApp.openById(id);
  WW_cwRequire_(/^WW\d+$/.test(code) && WW_getClassCode_(ss) === code &&
    ["NTL", "XVNT"].includes(branch) && WW_detectAttendanceBranch_("", ss) === branch,
    "WeWINLIB chưa xác minh được lớp và cơ sở.");
  return ss;
}
function WW_classWebPolicy(id, code, branch, isTest) {
  const ss = WW_cwBook_(id, code, branch);
  const name = WW_getClassDisplayName_(ss);
  const keywords = WW_mergeZaloKeywords_(["KIDS", "STARTERS", "MOVERS", "FLYERS"], ["TUTOR"]);
  const rule = isTest ? AIFB_getMinitestClassContext_(ss) : null;
  WW_cwRequire_(!rule || rule.ok, "Chưa xác định được mẫu Mini/Mocktest.");
  return { name, dailyZalo: WW_shouldCreateZaloQueueForClass_(name, keywords),
    classType: rule && rule.classType };
}
// Render exactly the selected test, without auto-feedback, rebuilding a UID map or sending mail.
function WW_classWebTestRecord(classId, student, entry, rowData) {
  WW_cwAccount_();
  const scores = entry.scores.map((v) => {
    if (!v) return "";
    const score = AIFB_parseStrictMinitestScore_(v);
    WW_cwRequire_(score, "Điểm không hợp lệ.");
    return score.display;
  });
  WW_cwRequire_(scores.length === 4 && scores.some(Boolean) && WW_safeText_(rowData[7]) &&
    WW_safeText_(rowData[8]) && !(entry.classType === "SMALL" && scores[1] && scores[2]),
    "Kiểm tra điểm hoặc nhận xét H/I.");
  const selectedEntry = Object.assign({}, entry, {scores});
  const report = AIFB_buildParentTestReport_({rowData, studentName: student.studentName,
    improvement: rowData[7], overview: rowData[8], selectedEntry});
  const record = AIFB_buildPortalMinitestRecord_({getId: () => classId}, student,
    student.profileFileId, student.profileUrl, selectedEntry, report, [], {});
  WW_cwRequire_(record && record.mocktest && report, "Không tạo được báo cáo.");
  return Object.assign(record, {marks: scores, readingWriting: entry.classType === "SMALL"
    ? scores[1] || scores[2] : AIFB_formatProfileReadingWriting_(scores[1], scores[2])});
}
// Use the same templates and field order as the Sheet sender for cross-channel deduplication.
function WW_classWebMessage(data) {
  WW_cwAccount_();
  const {className, studentId, studentName, recipient, parentName, dayLabel, lessonFocus,
    homework, generalComment, listening, reading, writing, speaking, testKey, classType} = data;
  const phone = WW_normalizeVietnamPhone_(data.raw);
  WW_cwRequire_(phone && WW_isSendEnabled_(data.enabled) && ["PH1","PH2"].includes(recipient),
    "Liên hệ Zalo không hợp lệ.");
  if (testKey) {
    const checked = WW_validateFinalScorePack_({listening, reading, writing, speaking, classType});
    WW_cwRequire_(checked.ok, "Điểm chưa phù hợp mẫu Zalo.");
    return {hash: WW_makeFinalReviewHash_({templateId: WW_FINAL_REVIEW_CFG.FINAL_TEMPLATE_ID,
      className, studentId, studentName, phone, recipient, listening, speaking,
      readingWriting: checked.readingWriting, testKey, classType})};
  }
  WW_cwRequire_(dayLabel, "Thiếu ngày báo bài.");
  const preview = WW_buildDailyZaloPreview_({studentName, dayLabel, className,
    baoBai:{lessonFocus, homework, generalComment}});
  return {preview, hash: WW_makeDailyHash_({dayLabel, className, studentId, studentName,
    parentName, phone, recipient, lessonFocus, homework, generalComment, preview})};
}
// Reuse the Office template and its approved addresses, but only for the frozen subset.
// Delivery belongs to the Connector so an ambiguous mail response cannot be retried automatically.
function WW_classWebOffice(id, code, branch, test, recipients) {
  WW_cwAccount_();
  const enabled = WW_safeText_(PropertiesService.getScriptProperties().getProperty("WEWIN_MINIMOCK_OFFICE_MAIL"));
  if (enabled !== "ON" && enabled !== id) return null;
  const ss = WW_cwBook_(id, code, branch);
  const sheet = ss.getSheetByName(AIFB_CFG.MINITEST_SHEET);
  WW_cwRequire_(sheet && recipients.length && test.key, "Thiếu bảng điểm Office.");
  const group = { sheet, sheetName: sheet.getName(), testKey:test.key, label:test.label,
    className: WW_getClassDisplayName_(ss), classType:recipients[0].mocktest.classType,
    hasAnyScore:true, isValidSchema:true, skillColumns:{listening:3,reading:4,writing:5,speaking:6} };
  const valuesByRow = recipients.map((r) => [r.studentId,r.studentName,...r.marks]);
  const options = { minitestGroups:[group], feedbackMetaByRow:recipients,
    minitestStudentIndex:{[AIFB_getMinitestSheetCacheKeyV2_(sheet)]:{valuesByRow}} };
  return AIFB_buildOfficeMinitestMail_(ss, options, test.key, 0);
}
// Use WeWINLIB's configured endpoint and signing key. Never return the key or accept a caller URL.
function WW_classWebPortal(input) {
  WW_cwRequire_(WW_classWebStatus().portalReady, "WeWINLIB chưa bật Portal.");
  const body = JSON.parse(JSON.stringify(input)), c = body.class;
  const ss = WW_cwBook_(c.classId, c.classCode, c.branchCode);
  WW_cwRequire_(c.classId === c.spreadsheetId && c.spreadsheetUrl === ss.getUrl() &&
    /^CLASSWEB\|[\w-]+$/.test(body.idempotencyKey) && body.schemaVersion === 1 &&
    ["sync_daily_bundle", "sync_minitest_bundle"].includes(body.action) &&
    Array.isArray(body.students) && body.students.length, "Gói Portal không hợp lệ.");
  const roster = WW_getClassStudentsFromFeedback_(ss);
  const seen = new Set();
  for (const r of body.students) {
    const rows = roster.filter((s) => s.studentId === r.studentId);
    WW_cwRequire_(rows.length === 1 && !seen.has(r.studentId) && r.profileFileId &&
      (EPBL_getSpreadsheetIdFromUrl_(rows[0].profileUrl) || EPBL_extractFileIdFromUrl_(rows[0].profileUrl)) === r.profileFileId &&
      rows[0].studentName.normalize("NFC").toUpperCase().replace(/\s+/g," ") ===
        r.studentName.normalize("NFC").toUpperCase().replace(/\s+/g," "),
      "Hồ sơ Portal khác danh sách đã xác nhận.");
    const profile = "https://docs.google.com/spreadsheets/d/" + r.profileFileId;
    WW_cwRequire_(/^[\w-]+$/.test(r.profileFileId) &&
      [profile, profile + "/edit"].includes(r.profileUrl), "Sai đường dẫn Student Profile.");
    r.profileUrl = profile + "/edit";
    if (body.action === "sync_minitest_bundle") {
      WW_cwRequire_(r.mocktest && Array.isArray(r.mocktests) && r.mocktests.length === 1 &&
        [r.mocktest, ...r.mocktests].every((t) => t && t.classId === ss.getId() &&
          t.classSpreadsheetId === ss.getId() && t.testUid && t.testUid === r.mocktest.testUid &&
          t.testKey && t.testKey === r.mocktest.testKey && (!t.classCode || t.classCode === c.classCode)),
        "Bài kiểm tra không thuộc lớp đã xác nhận.");
      r.mocktests = [r.mocktest];
    } else {
      WW_cwRequire_(!("mocktest" in r || "mocktests" in r), "Gói Daily chứa bài kiểm tra.");
    }
    seen.add(r.studentId);
  }
  if (body.action === "sync_daily_bundle") {
    const lesson = WW_getPortalBaoBaiDataByDate_(ss, body.day);
    WW_cwRequire_(lesson.hasAny && Object.keys(lesson).every((k) =>
      WW_safeText_(lesson[k]) === WW_safeText_(body.lesson[k])), "Báo bài vừa thay đổi.");
    body.lesson = lesson;
  }
  // Only one retry owner: ClassSyncJob. Never retry unrelated legacy Sheet jobs here.
  const response = WW_postPortalSyncPayload_(WW_getPortalMysqlSyncConfig_(), body);
  return {ok: response.ok === true, duplicate: response.duplicate === true, synced: Number(response.synced || 0)};
}
