// The existing Zalo sender alone handles messages, including night rejection retries.
function cwHeaders_(sheet, expected) {
  const actual = sheet.getRange(1, 1, 1, expected.length).getDisplayValues()[0];
  cwCheck_(
    expected.every((name, i) => actual[i] === name),
    "Sai thứ tự cột: " + sheet.getSheetId(),
  );
}
function cwEvidence_(zalo) {
  const log = cwSheet_(zalo, "ZALO_LOG"),
    receipts = cwSheet_(zalo, "_ProfileMessageReceipts");
  cwHeaders_(log, [
    "Thời gian gửi",
    "Loại tin",
    "Tên lớp",
    "Mã HV",
    "Tên học viên",
    "SĐT/Zalo UID",
    "Ngày học / Kỳ báo cáo",
    "Trạng thái",
    "Message ID",
    "Lỗi",
    "Hash nội dung",
  ]);
  cwHeaders_(receipts, ["Hash", "Kind", "State", "MessageId", "UpdatedAt"]);
  const known = new Map();
  if (log.getLastRow() > 1)
    log
      .getRange(2, 8, log.getLastRow() - 1, 4)
      .getDisplayValues()
      .forEach(([state, id, err, hash]) => {
        if (!hash || known.get(hash) === "SENT") return;
        if (state === "SENT") known.set(hash, id ? "SENT" : "UNKNOWN");
        else if (state === "ERROR") known.set(hash, /-133\b/.test(err) ? "QUEUED" : "UNKNOWN");
      });
  if (receipts.getLastRow() > 1)
    receipts
      .getRange(2, 1, receipts.getLastRow() - 1, 4)
      .getDisplayValues()
      .forEach(([hash, kind, state, id]) => {
        if (!hash || known.get(hash) === "SENT") return;
        if (state === "SENT") known.set(hash, id ? "SENT" : "UNKNOWN");
        else if (["SENDING", "DELIVERY_UNKNOWN"].includes(state) && !known.has(hash))
          known.set(hash, "UNKNOWN");
      });
  return known;
}
function cwVerify_(cfg, job, result) {
  const known = cwEvidence_(SpreadsheetApp.openById(cfg.get("ZALO_ID")));
  result.deliveries = job.deliveries
    .filter((d) => d.state === "QUEUED" && d.channel === "ZALO")
    .map((d) => ({
      channel: "ZALO",
      recipient: d.recipient,
      state: known.get(d.detail) || "QUEUED",
      detail: d.detail,
    }));
}
function cwQueuePlan_(ctx) {
  const { zalo, c, recipients, test, lesson, label, queueBranch: branch } = ctx;
  const contacts = cwSheet_(zalo, "CONTACTS").getDataRange().getDisplayValues(),
    head = contacts.shift();
  function col(field) {
    const i = head.indexOf(field);
    cwCheck_(i >= 0 && head.lastIndexOf(field) === i, "CONTACTS thiếu hoặc trùng " + field);
    return i;
  }
  const byCode = new Map(),
    idCol = col("Mã HV");
  for (const row of contacts) {
    const id = cwKey_(row[idCol]);
    if (id) byCode.set(id, byCode.has(id) ? null : row);
  }
  const queue = cwSheet_(zalo, test ? "FINAL_REVIEW" : "DAILY_QUEUE"),
    hashCol = test ? 18 : 21;
  const className = c.name
    .replace(/\s+/g, " ")
    .split(/\s+[-–—]\s+/)[0]
    .trim();
  const mirror = cwSheet_(
    zalo,
    (className + (test ? " FINAL" : "")).replace(/[\\\/?*\[\]:]/g, "-").slice(0, 99),
  );
  cwCheck_(queue.getSheetId() !== mirror.getSheetId(), "Trùng bảng hàng chờ.");
  const known = cwEvidence_(zalo);
  for (const sh of [queue, mirror]) {
    const recipient = ["Tên lớp", "Mã HV", "Tên học viên", "Tên phụ huynh", "SĐT phụ huynh"];
    const receipt = ["Thời gian gửi", "Message ID", "Lỗi", "Hash nội dung", "Người nhận"];
    const source = ["Mã lớp", "Chi nhánh", "File lớp"];
    cwHeaders_(
      sh,
      test
        ? [
            "Trạng thái",
            ...recipient,
            "Reading",
            "Writing",
            "Listening",
            "Speaking",
            "Nội dung feedback gốc",
            "Nội dung Zalo đã chỉnh",
            "Người duyệt",
            "Thời gian duyệt",
            ...receipt,
            "Loại lớp",
            ...source,
            "Ngày buổi kiểm tra",
          ]
        : [
            "Ngày học",
            ...recipient,
            "Zalo UID",
            "Bật gửi Zalo",
            "Link portal",
            "Trạng thái",
            "Có báo bài",
            "Có BTVN",
            "Nội dung buổi học",
            "Bài tập về nhà",
            "Nhận xét chung",
            "Nội dung Zalo preview",
            "Thời gian đủ dữ liệu",
            ...receipt,
            ...source,
          ],
    );
    if (sh.getLastRow() > 1)
      sh.getRange(2, hashCol, sh.getLastRow() - 1, 1)
        .getDisplayValues()
        .forEach(([hash]) => {
          if (hash && !known.has(hash)) known.set(hash, sh === queue ? "QUEUED" : "UNKNOWN");
        });
  }
  return recipients.flatMap((r) => {
    const studentId = r.studentId,
      studentName = r.studentName;
    const contact = byCode.get(cwKey_(studentId)),
      seen = new Set(),
      plan = [];
    if (!contact) return [{ recipient: studentId, skip: "Thiếu hoặc trùng CONTACTS" }];
    if (cwKey_(contact[col("Tên học viên")]) !== cwKey_(studentName))
      return [{ recipient: studentId, skip: "Tên học viên trên CONTACTS không khớp." }];
    for (const recipient of ["PH1", "PH2"]) {
      const suffix = recipient === "PH1" ? "" : " 2",
        get = (k) => cwText_(contact[col(k + suffix)]);
      const raw = get("SĐT phụ huynh"),
        phone = WW_normalizeVietnamPhone_(raw),
        parentName = get("Tên phụ huynh");
      if (recipient === "PH2" && !raw && !parentName) continue;
      const target = studentId + ":" + recipient;
      if (
        !/^(TRUE|YES|Y|CÓ|CO|1|BẬT|BAT)$/i.test(get("Bật gửi Zalo")) ||
        !phone ||
        !/^\+?[\d ().-]+$/.test(raw) ||
        seen.has(phone)
      ) {
        plan.push({ recipient: target, skip: "Không bật gửi, thiếu hoặc trùng số nhận." });
        continue;
      }
      seen.add(phone);
      let hash, row;
      if (test) {
        const [listening, reading, writing, speaking] = r.marks.map((x) => x || "Chưa có điểm"),
          classType = r.mocktest.classType;
        const readingWriting = WW_buildFinalReadingWritingScore_(reading, writing, classType);
        cwCheck_(
          [listening, speaking, readingWriting].every((x) => x.length <= 30),
          "Điểm vượt độ dài mẫu tin.",
        );
        hash = cwHash_({
          templateId: "610048",
          className,
          studentId,
          studentName,
          phone,
          recipient,
          listening,
          speaking,
          readingWriting,
          testKey: test.key,
          classType,
        });
        row = [
          "READY_TO_SEND",
          className,
          studentId,
          studentName,
          parentName,
          raw,
          reading,
          writing,
          listening,
          speaking,
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          hash,
          recipient,
          classType,
          c.code,
          branch,
          c.profileId,
          "",
        ];
      } else {
        const lessonFocus = lesson[0].trim(),
          homework = lesson[3].trim(),
          generalComment = lesson[5].trim(),
          dayLabel = label;
        const preview = WW_buildDailyZaloPreview_({
          studentName,
          dayLabel,
          className,
          baoBai: { lessonFocus, homework, generalComment },
        });
        hash = cwHash_({
          dayLabel,
          className,
          studentId,
          studentName,
          parentName,
          phone,
          recipient,
          lessonFocus,
          homework,
          generalComment,
          preview,
        });
        row = [
          label,
          className,
          studentId,
          studentName,
          parentName,
          raw,
          get("Zalo UID"),
          "TRUE",
          contact[col("Link portal")],
          "READY_TO_SEND",
          "TRUE",
          homework ? "TRUE" : "FALSE",
          lessonFocus,
          homework,
          generalComment,
          preview,
          new Date(),
          "",
          "",
          "",
          hash,
          recipient,
          c.code,
          branch,
          c.profileId,
        ];
      }
      plan.push({ recipient: target, queue, mirror, row, hash, known: known.get(hash) });
    }
    return plan;
  });
}
function cwQueueOne_(item) {
  if (item.skip) return { state: "SKIPPED", detail: item.skip };
  if (item.known) return { state: item.known, detail: item.hash };
  cwAppend_(item.queue, item.row);
  SpreadsheetApp.flush();
  cwAppend_(item.mirror, item.row);
  SpreadsheetApp.flush();
  return { state: "QUEUED", detail: item.hash };
}
function cwOffice_(ctx) {
  if (ctx.cfg.get("OFFICE_MAIL") !== "ON") return { state: "SKIPPED", detail: "Theo cấu hình Office." };
  const to = ctx.cfg.get("OFFICE_TO");
  cwCheck_(
    to && to.split(",").every((v) => /^[\w.+-]+@wewin\.edu\.vn$/i.test(v.trim())),
    "Chưa xác minh người nhận Office.",
  );
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const subject = "[Mini/Mocktest] " + ctx.c.name + " · " + ctx.test.label;
  const rows = ctx.recipients
    .map(
      (r) =>
        "<tr><td>" +
        esc(r.studentId) +
        "</td><td>" +
        esc(r.studentName) +
        "</td>" +
        r.marks
          .map((v) => {
            const n = AIFB_parseStrictMinitestScore_(v);
            return (
              "<td" +
              (n && n.numerator / n.denominator < 0.5
                ? ' style="color:#9f1239;background:#ffe4e6;font-weight:bold"'
                : "") +
              ">" +
              esc(v || "—") +
              "</td>"
            );
          })
          .join("") +
        "</tr>",
    )
    .join("");
  MailApp.sendEmail({
    to,
    subject,
    body: subject,
    htmlBody:
      "<h2>" +
      esc(subject) +
      '</h2><table border="1" cellpadding="7"><tr><th>Mã HV</th><th>Họ tên</th><th>L</th><th>R</th><th>W</th><th>S</th></tr>' +
      rows +
      "</table>",
  });
  return { state: "SENT" };
}
function cwAudit_(ctx, results) {
  const sheet = cwSheet_(ctx.zalo, "MINITEST_REVIEW_AUDIT");
  cwCheck_(sheet.getRange(1, 1).getDisplayValue() === "Run ID", "Sai mẫu nhật ký Mini/Mock.");
  const prior =
    sheet.getLastRow() > 1 &&
    sheet
      .getRange(2, 1, sheet.getLastRow() - 1, 1)
      .getDisplayValues()
      .some((r) => r[0] === ctx.pub.id);
  if (prior) return;
  const count = (ch, state) => results.filter((d) => d.channel === ch && d.state === state).length;
  const bad = results.filter((d) => ["FAILED", "UNKNOWN"].includes(d.state));
  cwAppend_(sheet, [
    ctx.pub.id,
    new Date(),
    bad.length ? "PARTIAL" : "SUCCESS",
    ctx.c.name,
    ctx.c.name,
    ctx.recipients[0].mocktest.classType,
    ctx.c.profileId,
    ctx.book.getUrl(),
    ctx.test.key,
    ctx.test.label,
    ctx.recipients.length,
    count("STUDENT", "DONE"),
    ctx.pub.snapshot.summary.skipped.length,
    count("STUDENT", "FAILED"),
    count("ZALO", "QUEUED"),
    count("ZALO", "SKIPPED"),
    count("ZALO", "UNKNOWN"),
    "",
    count("EMAIL", "SENT") ? "SENT" : "NOT_SENT",
    bad.map((d) => d.channel).join(", "),
  ]);
}
