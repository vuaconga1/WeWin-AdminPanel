// One immutable publication. Never call a legacy whole-class sender on a filtered roster.
function cwVerifiedMember_(ctx, c, branch, code, day) {
  const check = PROFILE_SEND_check_(ctx, {
    studentCode: code,
    profileFileId: c.profileId,
    dayLabel: day,
    messageKind: day ? "DAILY" : "FINAL",
  });
  // The legacy guard can allow deferred classes without verifying membership.
  return (
    check.allowed &&
    check.reason === "VERIFIED" &&
    check.classCode === c.code &&
    check.branchCode === branch &&
    check.profileFileId === c.profileId
  );
}
function cwPublish_(cfg, c, book, state, job, out, start) {
  const pub = job.publication,
    f = pub.snapshot,
    unit = f.unit,
    b = state.board,
    isTest = unit.startsWith("T:"),
    test = state.tests.find((t) => t.id === unit.slice(2));
  cwCheck_(
    f.cycle === b.cycle && (!isTest || test) && f.summary.zalo === (isTest || b.zalo),
    "Lớp hoặc kỳ đã thay đổi. Xem lại trước khi gửi.",
  );
  const day = isTest ? "" : unit.slice(2),
    label = day.split("-").reverse().join("/");
  const now = new Date(pub.createdAt);
  cwCheck_(
    isTest ||
      (day <= cwDay_(now) && (f.reason || now.getTime() < Date.parse(day + "T16:00:00Z") + 86400000)),
    "Đã quá hạn gửi.",
  );
  const zalo = SpreadsheetApp.openById(cfg.get("ZALO_ID")),
    ctx = PROFILE_SEND_load_(zalo);
  cwCheck_(!ctx.disabled, "Chưa xác minh được ghi danh.");
  const selected = new Set(f.summary.included);
  const queueBranch = cfg.get("BRANCH_CODE") || (cfg.branch === "NTL" ? "WeWIN01" : "XVNT");
  cwCheck_(
    selected.size === f.roster.length &&
      new Set(f.roster.map((r) => cwKey_(r.code))).size === selected.size,
    "Danh sách phát hành bị trùng.",
  );
  const select = (k) =>
    (k.startsWith(unit + ":") || (isTest && k.startsWith("F:"))) &&
    (k.includes(":lesson:") || selected.has(k.split(":").at(-1)));
  cwCheck_(
    Object.keys(f.values).every((k) => select(k) && b.values[k] === f.values[k]) &&
      Object.keys(b.values).every((k) => !select(k) || f.values[k] === b.values[k]),
    "Nội dung khác bản xem trước.",
  );
  const recipients = f.roster.map((r) => {
    const st = c.students.get(r.code);
    cwCheck_(
      st &&
        st.active &&
        st.file &&
        cwKey_(st.id) === r.code &&
        selected.has(r.code) &&
        b.members.includes(r.code) &&
        cwVerifiedMember_(ctx, c, queueBranch, r.code, day) &&
        (!day || cwEnrolled_(st.note, st.start, day)) &&
        cwKey_(st.name) === cwKey_(r.name),
      "Ghi danh đã thay đổi. Cần đối chiếu trước khi phát hành.",
    );
    const base = {
      studentId: st.id,
      studentName: st.name,
      profileFileId: st.file,
      profileUrl: "https://docs.google.com/spreadsheets/d/" + st.file + "/edit",
    };
    if (!isTest)
      return {
        ...base,
        attendanceStatus: f.values[unit + ":att:" + r.code],
        dailyRaw: f.values[unit + ":daily:" + r.code] || "",
        clearDaily: f.edition && f.clearedDaily && f.clearedDaily[r.code],
      };
    return cwTestRecord_(state, book, c, test, r, base, f);
  });
  cwCheck_(
    recipients.length && new Set(recipients.map((r) => r.profileFileId)).size === recipients.length,
    "Thiếu hoặc trùng Student Profile.",
  );
  const lesson = Array.from({ length: 6 }, (_, i) => f.values[unit + ":lesson:" + i] || "");
  const context = {
    cfg,
    c,
    book,
    zalo,
    recipients,
    label,
    lesson,
    test,
    pub,
    branch: cfg.branch,
    queueBranch,
  };
  const done = job.deliveries || [];
  // Finish both parents for one student in the same run. A retry for another
  // channel must never add a new recipient from a later CONTACTS edit.
  const pending = recipients.filter(
    (r) =>
      !done.some(
        (d) =>
          d.channel === "ZALO" &&
          (d.recipient === r.studentId || d.recipient.startsWith(r.studentId + ":")),
      ),
  );
  const queueContext = { ...context, recipients: pending };
  const plan = f.summary.zalo && pending.length ? cwQueuePlan_(queueContext) : [];
  if (!f.edition)
    cwCheck_(
      !plan.some((x) => x.known),
      "Đã có hàng chờ hoặc biên nhận từ Sheet. Academic cần đối soát.",
    );
  out.deliveries = [];
  function step(channel, recipient, fn, unsafe, inGroup) {
    const previous = done.find((d) => d.channel === channel && d.recipient === recipient);
    if (previous && previous.state !== "FAILED") return;
    if (!inGroup && Date.now() - start > 230000) {
      out.more = true;
      return;
    }
    let state = "DONE",
      detail = "";
    try {
      const result = fn();
      if (result) {
        state = result.state;
        detail = result.detail || "";
      }
    } catch (e) {
      state = unsafe ? "UNKNOWN" : "FAILED";
      detail = String(e.message || "").startsWith("CW: ")
        ? e.message.slice(4, 224)
        : "Kiểm tra quyền và kết nối.";
    }
    out.deliveries.push({ channel, recipient, state, detail });
  }
  for (const r of recipients) step("STUDENT", r.studentId, () => cwStudent_(context, r));
  // A profile identity failure must not propagate that file link to Portal.
  const blocked = () => out.more || out.deliveries.some((d) => d.state === "FAILED" || d.state === "UNKNOWN");
  if (blocked()) return;
  step("PORTAL", "CLASS", () => cwPortal_(context));
  if (blocked()) return;
  if (!isTest) step("ATTENDANCE", "CLASS", () => cwAttendance_(context));
  if (blocked()) return;
  if (plan.length) {
    // Check assignments and enrollment again after the slower Student Profile writes.
    const fresh = cwValidate_(cfg, job).c;
    const membership = PROFILE_SEND_load_(zalo);
    cwCheck_(
      !membership.disabled &&
        fresh.name === c.name &&
        pending.every((r) => {
          const s = fresh.students.get(cwKey_(r.studentId));
          return (
            s &&
            s.active &&
            s.file === r.profileFileId &&
            cwKey_(s.name) === cwKey_(r.studentName) &&
            (!day || cwEnrolled_(s.note, s.start, day)) &&
            cwVerifiedMember_(membership, c, queueBranch, r.studentId, day)
          );
        }),
      "Ghi danh vừa thay đổi, không tạo thêm hàng chờ.",
    );
    const current = cwQueuePlan_(queueContext);
    cwCheck_(
      plan.length === current.length &&
        current.every(
          (item, i) =>
            item.recipient === plan[i].recipient &&
            item.hash === plan[i].hash &&
            item.skip === plan[i].skip &&
            (!item.known || plan[i].known),
        ),
      "Liên hệ hoặc hàng chờ Zalo vừa thay đổi. Cần đối soát.",
    );
    let group = "";
    for (const item of current) {
      const student = item.recipient.split(":")[0];
      step("ZALO", item.recipient, () => cwQueueOne_(item), true, group === student);
      if (out.more) return;
      group = student;
    }
  } else if (!f.summary.zalo)
    step("ZALO", "CLASS", () => ({ state: "SKIPPED", detail: "Không thuộc nhóm Zalo." }));
  if (isTest) {
    step("EMAIL", "OFFICE", () => cwOffice_(context), true);
    step("AUDIT", "CLASS", () => cwAudit_(context, done.concat(out.deliveries)), true);
  } else if (/TUTOR/i.test(c.name))
    step("AUDIT", "CLASS", () => cwTutor_(context, done.concat(out.deliveries)));
}
function cwTestRecord_(state, book, c, test, r, base, f) {
  const cfg = book.getSheetByName("_Minitest_Config");
  const configured =
    cfg &&
    cfg
      .getDataRange()
      .getDisplayValues()
      .find((row) => cwKey_(row[0]) === "CLASS_TYPE");
  const type =
    state.policy.classType ||
    (configured && cwKey_(configured[1])) ||
    (/TUTOR/i.test(c.name)
      ? "LARGE"
      : /KIDS|STARTERS|MOVERS|FLYERS/i.test(c.name)
        ? "SMALL"
        : /KET|GRAMMAR|IELTS/i.test(c.name)
          ? "LARGE"
          : "");
  cwCheck_(["SMALL", "LARGE"].includes(type), "Không nhận diện được mẫu lớp.");
  const scores = test.skills.map((_, j) => cwText_(f.values[f.unit + ":" + j + ":" + r.code]));
  if (scores.length === 3) scores.splice(2, 0, "");
  cwCheck_(
    scores.some(Boolean) && scores.every((s) => !s || AIFB_parseStrictMinitestScore_(s)),
    "Điểm không hợp lệ.",
  );
  // WeWINLIB hashes the normalized score, including decimal commas as dots.
  scores.forEach((s, i) => {
    if (s) scores[i] = AIFB_parseStrictMinitestScore_(s).display;
  });
  cwCheck_(type !== "SMALL" || !scores[1] || !scores[2], "Lớp nhỏ có cả R và W.");
  const entry = {
    classType: type,
    className: c.name,
    label: test.label,
    scores,
    headers: ["L", "R", "W", "S"],
    hasAnyScore: true,
  };
  const rowData = [
    base.studentId,
    r.name,
    ..."CDEFGHI".split("").map((k) => f.values["F:" + k + ":" + r.code] || ""),
  ];
  cwCheck_(rowData[7].trim() && rowData[8].trim(), "Thiếu H và I.");
  const reportText = AIFB_buildParentTestReport_({
    rowData,
    studentName: r.name,
    improvement: rowData[7],
    overview: rowData[8],
    selectedEntry: entry,
  });
  const names = ["Listening", "Reading", "Writing", "Speaking"];
  if (type === "SMALL") names[1] = names[2] = "Reading & Writing";
  const skillScores = scores.flatMap((score, i) => (score ? [{ label: names[i], score }] : []));
  const average =
    Math.round(
      (skillScores.reduce((sum, x) => sum + AIFB_parseStrictMinitestScore_(x.score).value, 0) * 100) /
        skillScores.length,
    ) / 100;
  const mocktest = {
    testUid: test.id,
    testKey: test.key,
    testName: c.name + " — " + test.label,
    testLabel: test.label,
    classId: c.profileId,
    classSpreadsheetId: c.profileId,
    className: c.name,
    classType: type,
    displayOrder: test.index,
    average,
    scores: skillScores.map((x) => x.score),
    skillScores,
    feedbackText: reportText,
    source: "MINITEST_LIVE",
  };
  return { ...base, reportText, mocktest, mocktests: [mocktest], marks: scores };
}
function cwPortal_(ctx) {
  const { cfg, c, book, recipients, test, label, lesson, pub, branch } = ctx;
  const url = cfg.get("PORTAL_URL"),
    key = cfg.get("PORTAL_SECRET");
  cwCheck_(
    /^https:\/\/[\w.-]+\/api\/index\.php$/.test(url) && key.length >= 32,
    "Thiếu cấu hình Portal.",
  );
  const payload = {
    action: test ? "sync_minitest_bundle" : "sync_daily_bundle",
    schemaVersion: 1,
    sentAt: Utilities.formatDate(new Date(pub.createdAt), CW_TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"),
    class: {
      classId: c.profileId,
      spreadsheetId: c.profileId,
      spreadsheetUrl: book.getUrl(),
      classCode: c.code,
      branchCode: branch,
      className: c.name,
      teacherName: c.staff
        .filter((x) => x.role !== "TA")
        .map((x) => x.name)
        .join(" + "),
      rawTitle: book.getSheetByName("DiemDanh").getRange("C1").getDisplayValue(),
    },
    students: recipients.map(({ marks, clearDaily, ...r }) => r),
    idempotencyKey: "CLASSWEB|" + pub.id,
  };
  if (!test) {
    const materialsUrl = (lesson[4].match(/https?:\/\/[^\s<>"']+/i) || [])[0] || "";
    payload.day = label;
    payload.lesson = {
      hasAny: true,
      status: "Đã ghi nhận",
      lessonFocus: lesson[0],
      vocabularyGrammar: lesson[1],
      skillsPracticed: lesson[2],
      homeworkPractice: lesson[3],
      homeworkUrl: "",
      materialsText: lesson[4].replace(materialsUrl, "").trim(),
      materialsUrl,
      teacherNote: lesson[5],
    };
  }
  const raw = JSON.stringify(payload),
    timestamp = String(Math.floor(Date.now() / 1000));
  const signature = cwHex_(
    Utilities.computeHmacSha256Signature(timestamp + "\n" + raw, key, Utilities.Charset.UTF_8),
  );
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { "X-WEW-Sync-Timestamp": timestamp, "X-WEW-Sync-Signature": signature },
    payload: raw,
    muteHttpExceptions: true,
    followRedirects: false,
  });
  cwCheck_(res.getResponseCode() === 200, "Portal không nhận yêu cầu.");
  const result = JSON.parse(res.getContentText());
  cwCheck_(
    result.ok && (result.duplicate || Number(result.synced) === recipients.length),
    "Portal chưa xác nhận đủ học viên.",
  );
}
function cwLiteral_(value) {
  return typeof value === "string" && value ? "'" + value : value;
}
function cwSet_(cell, value) {
  cwCheck_(!cell.getFormula() && cell.canEdit(), "Ô đích đang được bảo vệ hoặc có công thức.");
  if (cell.getDisplayValue() !== String(value)) cell.setValue(cwLiteral_(value));
}
function cwSlot_(sheet, header, first, day, n, existingOnly) {
  const cols = sheet.getMaxColumns() - first + 1;
  cwCheck_(cols > 0, "Không có cột hợp lệ.");
  const headers = sheet.getRange(header, first, 1, cols).getValues()[0],
    days = headers.map(cwDate_);
  const date = cwDate_(day);
  cwCheck_(date && days.filter((d) => d === date).length <= 1, "Trùng ngày ở Student Profile.");
  let idx = days.indexOf(date);
  if (idx < 0 && existingOnly) return null;
  if (idx < 0) {
    idx = headers.indexOf("");
    cwCheck_(
      idx >= 0 && sheet.getRange(header, first + idx, n + 1, 1).isBlank(),
      "Hết cột trống ở Student Profile.",
    );
    const cell = sheet.getRange(header, first + idx);
    cwSet_(cell, new Date(date + "T00:00:00+07:00"));
  }
  return first + idx;
}
function cwStudentDaily_(daily, label, r) {
  if (!r.dailyRaw && !r.clearDaily) return;
  cwCheck_(cwKey_(daily.getRange("A2").getDisplayValue()) === cwKey_(r.studentId), "Sai mã Daily.");
  const column = cwSlot_(daily, 1, 3, label, 1, !r.dailyRaw);
  if (!column) return;
  const cell = daily.getRange(2, column);
  if (!r.dailyRaw) {
    const current = cell.getDisplayValue();
    if (!current) return;
    cwCheck_(current === r.clearDaily, "Điểm Daily đã thay đổi, cần đối soát.");
  }
  cwSet_(cell, r.dailyRaw);
}
function cwStudent_(ctx, r) {
  const profile = SpreadsheetApp.openById(r.profileFileId);
  const att = cwSheet_(profile, "DiemDanh");
  cwCheck_(
    cwKey_(att.getRange("A3").getDisplayValue()) === cwKey_(r.studentId),
    "Sai mã Student Profile.",
  );
  if (ctx.test) {
    const ledger = cwSheet_(profile, "_Minitest_Ledger"),
      report = cwSheet_(profile, "Báo cáo cá nhân"),
      t = r.mocktest;
    const record = [ctx.c.profileId, t.testUid, r.studentId].join("|");
    const rows = ledger.getDataRange().getDisplayValues();
    cwHeaders_(ledger, [
      "RecordKey",
      "StudentId",
      "StudentName",
      "ClassSpreadsheetId",
      "ClassName",
      "ClassType",
      "TestUid",
      "TestLabel",
      "CycleId",
      "Listening",
      "Reading",
      "Writing",
      "Speaking",
      "SourceSheet",
      "SourceTestKey",
      "FirstSeenAt",
      "LastSyncedAt",
      "Status",
      "DisplayOrder",
      "FeedbackText",
    ]);
    const matches = rows.flatMap((row, i) => (row[0] === record ? [i + 1] : []));
    cwCheck_(matches.length <= 1, "Trùng mã bài trong ledger.");
    const now = new Date(),
      n = matches[0] || ledger.getLastRow() + 1;
    const first = matches.length ? ledger.getRange(n, 16).getValue() : now;
    const slot = 3 + (ctx.test.index - 1) * 3;
    cwCheck_(slot + 2 <= report.getMaxColumns() && ctx.test.index <= 8, "Không còn ô báo cáo.");
    const old = cwText_(report.getRange(7, slot).getDisplayValue());
    cwCheck_(!old || old === t.testName || old === t.testLabel, "Bài khác đang chiếm vị trí báo cáo.");
    cwRow_(ledger, n, [
      record,
      r.studentId,
      r.studentName,
      ctx.c.profileId,
      ctx.c.name,
      t.classType,
      t.testUid,
      t.testLabel,
      cwDay_(new Date(ctx.pub.createdAt)).slice(0, 7),
      ...r.marks,
      "Minitest.Mocktest",
      t.testKey,
      first,
      now,
      "ACTIVE",
      ctx.test.index,
      r.reportText,
    ]);
    cwSet_(report.getRange(7, slot), t.testName);
    const [l, rd, w, s] = r.marks;
    const rw = t.classType === "SMALL" ? rd || w : AIFB_formatProfileReadingWriting_(rd, w);
    [l, rw, s].forEach((score, i) => cwSet_(report.getRange(9, slot + i), score));
    cwSet_(report.getRange(12, slot), r.reportText);
  } else {
    const bb = cwSheet_(profile, "Baobai"),
      daily = cwSheet_(profile, "Daily data");
    cwStudentDaily_(daily, ctx.label, r);
    // Some older profiles have a date in C; otherwise keep C reserved for the bridge.
    const a = cwSlot_(att, 2, cwDate_(att.getRange("C2").getValue()) ? 3 : 4, ctx.label, 1),
      b = cwSlot_(bb, 1, 2, ctx.label, 6);
    cwSet_(att.getRange(3, a), r.attendanceStatus);
    ctx.lesson.forEach((v, i) => cwSet_(bb.getRange(i + 2, b), v));
  }
  SpreadsheetApp.flush();
}
function cwRow_(sheet, n, row) {
  cwCheck_(n <= sheet.getMaxRows() && row.length <= sheet.getMaxColumns(), "Hết vùng dữ liệu trong mẫu.");
  const dest = sheet.getRange(n, 1, 1, row.length);
  cwCheck_(
    dest.canEdit() && !dest.getFormulas()[0].some(Boolean),
    "Vùng đích bị khóa hoặc có công thức.",
  );
  dest.setValues([row.map(cwLiteral_)]);
}
function cwUpsert_(sheet, row) {
  const key = row.at(-1),
    n = sheet.getLastRow();
  const matches =
    n < 2
      ? []
      : sheet
          .getRange(2, row.length, n - 1, 1)
          .getDisplayValues()
          .flatMap(([v], i) => (v === key ? [i + 2] : []));
  cwCheck_(matches.length <= 1, "Trùng khóa dữ liệu trung tâm.");
  if (matches.length) {
    const previous = sheet.getRange(matches[0], 1, 1, row.length).getDisplayValues()[0];
    cwCheck_(
      previous.at(-1) === key &&
        previous[2] === row[2] &&
        (!["NTL", "XVNT"].includes(previous[1]) || previous[1] === row[1]),
      "Khóa lớp hoặc chi nhánh đã đổi.",
    );
    cwRow_(sheet, matches[0], row);
  } else cwAppend_(sheet, row);
}
function cwAttendance_(ctx) {
  const ss = SpreadsheetApp.openById(ctx.cfg.get("ATTENDANCE_ID"));
  const prefix = ctx.label.split("/").reverse().join("") + "|" + ctx.c.code + "|";
  const log = cwSheet_(ss, "ATTENDANCE_LOG"),
    backup = ss.getSheetByName("backup");
  const existing = new Map();
  let target = null;
  for (const sheet of [log, backup].filter(Boolean)) {
    cwHeaders_(sheet, [
      "Ngày học",
      "Chi nhánh",
      "Mã lớp",
      "Tên lớp",
      "Mã HV",
      "Tên học viên",
      "Trạng thái",
      "Thời gian ghi",
      "Khóa dữ liệu",
    ]);
    const n = sheet.getLastRow();
    if (n < 2) continue;
    sheet
      .getRange(2, 9, n - 1, 1)
      .getDisplayValues()
      .forEach(([key], i) => {
        if (!key.startsWith(prefix)) return;
        cwCheck_(
          (!target || target === sheet) && !existing.has(key),
          "Trùng dữ liệu điểm danh giữa các dòng hoặc backup.",
        );
        target = sheet;
        existing.set(key, i + 2);
      });
  }
  if (!target) target = log;
  const keys = new Set();
  const rows = ctx.recipients.map((r) => {
    const status = WW_normalizeAttendanceStatus_(r.attendanceStatus);
    cwCheck_(status, "Trạng thái điểm danh không hợp lệ.");
    const part = cwKey_(r.studentId)
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    cwCheck_(part && !keys.has(part), "Trùng khóa điểm danh học viên.");
    keys.add(part);
    return [
      ctx.label,
      ctx.branch,
      ctx.c.code,
      ctx.c.name,
      r.studentId,
      r.studentName,
      status,
      new Date(),
      prefix + part,
    ];
  });
  for (const row of rows) {
    const n = existing.get(row[8]);
    if (!n) {
      cwAppend_(target, row);
      continue;
    }
    const prev = target.getRange(n, 1, 1, 9).getDisplayValues()[0];
    cwCheck_(
      prev[8] === row[8] &&
        prev[2] === row[2] &&
        cwKey_(prev[4]) === cwKey_(row[4]) &&
        (!["NTL", "XVNT"].includes(prev[1]) || prev[1] === ctx.branch),
      "Khóa điểm danh hoặc chi nhánh đã đổi.",
    );
    cwRow_(target, n, row);
  }
  SpreadsheetApp.flush();
}
function cwAppend_(sheet, row) {
  sheet.appendRow(row.map(cwLiteral_));
}
function cwTutor_(ctx, results) {
  const sh = cwSheet_(SpreadsheetApp.openById(ctx.cfg.get("ATTENDANCE_ID")), "TUTOR_SUBMISSION_LOG");
  cwHeaders_(sh, [
    "Ngày học",
    "Chi nhánh",
    "Mã lớp",
    "Tên lớp",
    "Tên giáo viên",
    "Tiêu đề lớp gốc",
    "Thời gian bấm nút",
    "Có điểm danh",
    "Số học viên có điểm danh",
    "Có báo bài",
    "Chủ đề buổi học",
    "Đã tạo Zalo queue",
    "Trạng thái Zalo",
    "Kết quả chấm công",
    "Chi tiết lỗi",
    "Khóa dữ liệu",
  ]);
  const key = ctx.label.split("/").reverse().join("") + "|" + ctx.c.code;
  const queued = results.some((d) => d.channel === "ZALO" && ["QUEUED", "SENT"].includes(d.state));
  cwUpsert_(sh, [
    ctx.label,
    ctx.branch,
    ctx.c.code,
    ctx.c.name,
    ctx.c.staff.map((x) => x.name).join(" + "),
    ctx.book.getSheetByName("DiemDanh").getRange("C1").getDisplayValue(),
    new Date(ctx.pub.createdAt),
    "TRUE",
    ctx.recipients.length,
    "TRUE",
    ctx.lesson[0],
    queued ? "TRUE" : "FALSE",
    queued ? "Đã tạo" : "Không tạo",
    "ĐẠT",
    "",
    key,
  ]);
}
