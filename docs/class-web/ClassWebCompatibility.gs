/** Read-only guard shared by LIB and the Gmail Zalo sender. Uses existing Google Sheets access. */
function PROFILE_SEND_key_(value) {
  return String(value == null ? "" : value)
    .trim()
    .toUpperCase();
}
function PROFILE_SEND_day_(value) {
  if (value instanceof Date && !isNaN(value.getTime()))
    return Utilities.formatDate(value, "Asia/Ho_Chi_Minh", "yyyy-MM-dd");
  const text = String(value || "").trim();
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let y, m, d;
  if (match) {
    y = +match[1];
    m = +match[2];
    d = +match[3];
  } else {
    match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) return "";
    d = +match[1];
    m = +match[2];
    y = +match[3];
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return "";
  return y + "-" + ("0" + m).slice(-2) + "-" + ("0" + d).slice(-2);
}
function PROFILE_SEND_load_(zaloSS) {
  function rows(name, width) {
    const sheet = zaloSS.getSheetByName(name);
    if (!sheet) throw new Error("MEMBERSHIP_NOT_READY: " + name);
    return sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues() : [];
  }
  const gate = zaloSS.getSheetByName("_ProfileMembershipGate");
  if (!gate) throw new Error("MEMBERSHIP_NOT_READY: rollout gate missing.");
  if (gate.getRange(2, 1).getValue() !== true) return { disabled: true };
  const branches = rows("_ProfileMembershipBranches", 4);
  const revisions = {};
  const seen = {};
  branches.forEach(function (row) {
    revisions[row[0]] = Number(row[1]);
    seen[row[0]] = new Date(row[2]).getTime();
  });
  const classes = rows("_ProfileMembershipClasses", 6).filter(function (row) {
    return Number(row[2]) === revisions[row[0]];
  });
  const history = rows("_ProfileMembershipHistory", 7)
    .filter(function (row) {
      const event = String(row[5] || "").split(":");
      return event.length === 2 && Number(event[1]) <= Number(revisions[event[0]] || 0);
    })
    .map(function (row) {
      const copy = row.slice();
      const event = String(copy[6] || "").split(":");
      if (copy[4] && (event.length !== 2 || Number(event[1]) > Number(revisions[event[0]] || 0)))
        copy[4] = "";
      return copy;
    });
  return { branches: branches, revisions: revisions, seen: seen, classes: classes, history: history };
}
function PROFILE_SEND_check_(context, identity) {
  if (context.disabled) return { allowed: true, reason: "OBSERVE_UNCHANGED" };
  const student = PROFILE_SEND_key_(identity.studentCode);
  const day = PROFILE_SEND_day_(identity.dayLabel);
  if (!student || (!day && identity.messageKind !== "FINAL"))
    return { allowed: false, reason: "MISSING_STUDENT_OR_LESSON_DATE" };
  const candidates = context.classes.filter(function (row) {
    if (identity.profileFileId) return row[3] === identity.profileFileId;
    if (identity.classCode && identity.branchCode)
      return row[0] === identity.branchCode && row[1] === PROFILE_SEND_key_(identity.classCode);
    return (
      identity.allowLegacyName === true &&
      PROFILE_SEND_key_(row[4]) === PROFILE_SEND_key_(identity.className)
    );
  });
  if (candidates.length !== 1) return { allowed: false, reason: "CLASS_IDENTITY_AMBIGUOUS" };
  const chosen = candidates[0];
  if (!/^WW\d+$/.test(chosen[1])) return { allowed: false, reason: "CLASS_IDENTITY_UNRESOLVED" };
  // The owner explicitly excluded this class from the rollout; keep its existing send policy.
  if (chosen[1] === "WW00275")
    return {
      allowed: true,
      reason: "DEFERRED_UNCHANGED",
      branchCode: chosen[0],
      classCode: chosen[1],
      profileFileId: chosen[3],
      revision: chosen[2],
    };
  if (!context.seen[chosen[0]] || Date.now() - context.seen[chosen[0]] > 180000)
    return { allowed: false, reason: "MEMBERSHIP_STALE" };
  function localDay(value) {
    if (!value) return "";
    return Utilities.formatDate(new Date(value), "Asia/Ho_Chi_Minh", "yyyy-MM-dd");
  }
  const allowed = context.history.some(function (row) {
    if (row[0] !== student || row[1] !== chosen[0] || row[2] !== chosen[1]) return false;
    const start = localDay(row[3]);
    const end = localDay(row[4]);
    if (!day) return identity.messageKind === "FINAL" && !end;
    return (!start || day >= start) && (!end || day < end);
  });
  return {
    allowed: allowed,
    reason: allowed ? "VERIFIED" : "MEMBERSHIP_NOT_VALID",
    branchCode: chosen[0],
    classCode: chosen[1],
    profileFileId: chosen[3],
    revision: chosen[2],
  };
}

function AIFB_buildParentTestReport_(params) {
  const rowData = params.rowData || [];
  const studentName = AIFB_safeText_(params.studentName || rowData[1] || "học viên");
  const improvement = AIFB_safeText_(params.improvement);
  const overview = AIFB_safeText_(params.overview);
  const selectedEntries = params.selectedEntries || [];
  const selectedEntry =
    params.selectedEntry || AIFB_pickMinitestTestEntry_(selectedEntries, params.testKey);

  const scoreLines = AIFB_buildMinitestScoreLines_(selectedEntry);
  const testLabel = selectedEntry
    ? AIFB_safeText_(
        selectedEntry.displayLabel ||
          [selectedEntry.className || "", selectedEntry.label || ""]
            .filter(function (value) {
              return AIFB_safeText_(value);
            })
            .join(" \u2014 "),
      )
    : "";

  const participationLine = AIFB_joinSentences_([AIFB_safeText_(rowData[6]), overview, improvement]);

  const lines = [];
  lines.push("Dạ em chào Quý PH,");
  lines.push(
    "Em liên lạc để gửi báo cáo tình hình học tập và điểm kiểm tra của bé " + studentName + " ạ",
  );
  lines.push("");
  lines.push("📝 Điểm kiểm tra" + (testLabel ? " — " + testLabel : "") + ":");
  scoreLines.forEach(function (line) {
    lines.push(line);
  });
  lines.push("");
  lines.push("✍ Báo cáo tình hình học tập:");
  lines.push("- Kỹ năng nghe: " + AIFB_safeText_(rowData[2]));
  lines.push("- Kỹ năng nói-phát âm: " + AIFB_safeText_(rowData[3]));
  lines.push("- Kỹ năng đọc-viết-từ vựng-ngữ pháp: " + AIFB_safeText_(rowData[4]));
  lines.push("- Bài tập về nhà: " + AIFB_safeText_(rowData[5]));
  lines.push("- Tham gia lớp học: " + participationLine);
  lines.push("");
  lines.push(
    "📣 Trong thời gian tới, ba/mẹ cần hỗ trợ gì thêm về việc học của con, ba/mẹ liên lạc với trung tâm nhé 📣",
  );
  lines.push("💟 WEWIN xin chân thành cảm ơn Quý PH đã tin tưởng và đồng hành 💟");
  lines.push("");
  lines.push("WEWIN Education");

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function AIFB_safeText_(value) {
  return String(value == null ? "" : value).trim();
}
function AIFB_pickMinitestTestEntry_(selectedEntries, testKey) {
  const entries = (selectedEntries || []).filter(function (e) {
    return e && e.hasAnyScore;
  });
  if (!entries.length) return null;

  const requestedKey = AIFB_safeText_(testKey);
  if (requestedKey) {
    return (
      entries.find(function (entry) {
        return AIFB_safeText_(entry.testKey) === requestedKey;
      }) || null
    );
  }

  // Không truyền testKey (ví dụ nút gửi một học viên): lấy bài cuối cùng
  // trong danh sách đã quét, không suy đoán theo chữ Final/Exam/Cuối kỳ.
  return entries[entries.length - 1];
}
function AIFB_buildMinitestScoreLines_(entry) {
  if (!entry) {
    return [
      "- Listening: Chưa có điểm",
      "- Reading: Chưa có điểm",
      "- Writing: Chưa có điểm",
      "- Speaking: Chưa có điểm",
    ];
  }

  const lines = ["- Listening: " + AIFB_findScoreBySkill_(entry, "listening")];
  if (entry.classType === "SMALL") {
    lines.push(
      "- Reading & Writing: " +
        (AIFB_findScoreBySkill_(entry, "reading") !== "Chưa có điểm"
          ? AIFB_findScoreBySkill_(entry, "reading")
          : AIFB_findScoreBySkill_(entry, "writing")),
    );
  } else {
    lines.push("- Reading: " + AIFB_findScoreBySkill_(entry, "reading"));
    lines.push("- Writing: " + AIFB_findScoreBySkill_(entry, "writing"));
  }
  lines.push("- Speaking: " + AIFB_findScoreBySkill_(entry, "speaking"));
  return lines;
}
function AIFB_findScoreBySkill_(entry, skillKey) {
  const headers = entry && entry.headers ? entry.headers : [];
  const scores = entry && entry.scores ? entry.scores : [];
  const target = AIFB_normalizeSkillLabel_(skillKey);

  for (let i = 0; i < headers.length; i++) {
    const normalized = AIFB_normalizeSkillLabel_(headers[i]);
    if (normalized === target) {
      return AIFB_formatScoreValue_(scores[i]);
    }
  }

  // Mẫu Student Profile cũ có một cột gộp R&W. Quy ước trả điểm gộp qua
  // nhánh Reading và để Writing trống, tránh nhân đôi cùng một điểm rồi bị
  // validator lớp nhỏ hiểu nhầm là giáo viên đã nhập cả R lẫn W.
  const combinedRwIndex = headers.findIndex(function (header) {
    return AIFB_normalizeSkillLabel_(header) === "reading_writing";
  });
  if (combinedRwIndex >= 0) {
    if (target === "reading" || target === "reading_writing") {
      return AIFB_formatScoreValue_(scores[combinedRwIndex]);
    }
    if (target === "writing") return "Chưa có điểm";
  }

  // Bố cục chuẩn của Class Profile luôn là L | R | W | S.  Không dùng
  // fallback 3 cột cho bố cục này vì nó sẽ lấy nhầm R làm cả Reading và
  // Writing (và có thể lấy W làm Speaking).
  const schema = AIFB_safeText_(entry && entry.schema).toUpperCase();
  if (schema === "CANONICAL_4" || headers.length >= 4 || scores.length >= 4) {
    if (target === "listening") return AIFB_formatScoreValue_(scores[0]);
    if (target === "reading") return AIFB_formatScoreValue_(scores[1]);
    if (target === "writing") return AIFB_formatScoreValue_(scores[2]);
    if (target === "speaking") return AIFB_formatScoreValue_(scores[3]);
    if (target === "reading_writing") {
      const reading = AIFB_formatScoreValue_(scores[1]);
      const writing = AIFB_formatScoreValue_(scores[2]);
      return reading !== "Chưa có điểm" ? reading : writing;
    }
  }

  // Fallback theo bố cục cũ 3 cột: Listening | Reading & Writing | Speaking
  if (target === "listening" && scores.length >= 1) {
    return AIFB_formatScoreValue_(scores[0]);
  }
  if (target === "reading_writing" && scores.length >= 2) {
    return AIFB_formatScoreValue_(scores[1]);
  }
  if (target === "reading" && scores.length >= 2) {
    return AIFB_formatScoreValue_(scores[1]);
  }
  if (target === "writing" && scores.length >= 2) {
    return AIFB_formatScoreValue_(scores[1]);
  }
  if (target === "speaking" && scores.length >= 3) {
    return AIFB_formatScoreValue_(scores[2]);
  }

  return "Chưa có điểm";
}
function AIFB_normalizeSkillLabel_(value) {
  const text = AIFB_safeText_(value).toLowerCase().trim();
  if (text === "l") return "listening";
  if (text === "r") return "reading";
  if (text === "w") return "writing";
  if (text === "r&w" || text === "rw") return "reading_writing";
  if (text === "s") return "speaking";
  if (/listening|nghe/.test(text)) return "listening";
  if (/reading|đọc|doc/.test(text) && !/writing|viết|viet/.test(text)) return "reading";
  if (/writing|viết|viet/.test(text) && !/reading|đọc|doc/.test(text)) return "writing";
  if (/reading.*writing|writing.*reading|đọc.*viết|doc.*viet|read.*write/.test(text))
    return "reading_writing";
  if (/speaking|nói|noi/.test(text)) return "speaking";
  return AIFB_safeText_(value).toLowerCase();
}
function AIFB_formatScoreValue_(value) {
  return AIFB_isBlank_(value) ? "Chưa có điểm" : String(value);
}
function AIFB_isBlank_(value) {
  return value === null || value === "" || String(value).trim() === "";
}
function AIFB_joinSentences_(parts) {
  return (parts || [])
    .map(function (x) {
      return AIFB_safeText_(x);
    })
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
function WW_buildDailyZaloPreview_(data) {
  const d = data || {};
  const b = d.baoBai || {};
  const lines = [];
  lines.push("WEWIN báo bài hằng buổi");
  lines.push("");
  lines.push("Tên HV: " + (d.studentName || "học viên"));
  lines.push("Lớp: " + (d.className || ""));
  lines.push("Ngày học: " + (d.dayLabel || ""));
  lines.push("Nội dung bài học: " + (b.lessonFocus || "Chưa cập nhật"));
  lines.push("Nhận xét chung: " + (b.generalComment || "Không có ghi chú thêm"));
  lines.push("Bài tập về nhà: " + (b.homework || "Chưa cập nhật"));
  lines.push("");
  lines.push("WEWIN Education");
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function WW_buildFinalReadingWritingScore_(reading, writing, classType) {
  const r = WW_safeText_(reading);
  const w = WW_safeText_(writing);
  const hasReading = WW_isAvailableFinalScore_(r);
  const hasWriting = WW_isAvailableFinalScore_(w);

  if (classType === "SMALL") {
    if (hasReading && hasWriting) {
      throw new Error("Lớp nhỏ chỉ được có một điểm Reading hoặc Writing.");
    }
    return hasReading ? r : hasWriting ? w : "Chưa có điểm";
  }
  if (!hasReading && !hasWriting) return "Chưa có điểm";

  return "R: " + (hasReading ? r : "Chưa có điểm") + " | W: " + (hasWriting ? w : "Chưa có điểm");
}
function WW_safeText_(value) {
  return String(value == null ? "" : value).trim();
}
function WW_isAvailableFinalScore_(value) {
  const text = WW_safeText_(value).toLowerCase();
  return text && text !== "chưa có điểm" && text !== "chua co diem";
}
function AIFB_formatProfileReadingWriting_(reading, writing) {
  const r = AIFB_safeText_(reading);
  const w = AIFB_safeText_(writing);
  if (!r && !w) return "";
  const missing = "Ch\u01b0a c\u00f3 \u0111i\u1ec3m";
  return "R: " + (r || missing) + " | W: " + (w || missing);
}
function AIFB_parseStrictMinitestScore_(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !isNaN(value.getTime())) {
    return null;
  }

  const text = AIFB_safeText_(value).replace(",", ".");
  const match = text.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!match) return null;

  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (
    !isFinite(numerator) ||
    !isFinite(denominator) ||
    denominator <= 0 ||
    numerator < 0 ||
    numerator > denominator
  ) {
    return null;
  }

  return {
    display: match[1] + "/" + match[2],
    numerator: numerator,
    denominator: denominator,
    value: Math.round((numerator / denominator) * 10 * 100) / 100,
  };
}
function WW_normalizeVietnamPhone_(phone) {
  let digits = WW_safeText_(phone).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.indexOf("84") === 0) digits = "0" + digits.slice(2);
  if (digits.length !== 10 || digits.charAt(0) !== "0") return "";
  return "84" + digits.slice(1);
}
function WW_normalizeAttendanceStatus_(value) {
  const normalized = WW_removeVietnameseAccents_(WW_safeText_(value))
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (
    normalized === "DUNG GIO" ||
    normalized === "DUNGGIO" ||
    normalized === "CO" ||
    normalized === "CO MAT"
  ) {
    return "Đúng giờ";
  }
  if (normalized === "DI TRE" || normalized === "TRE") {
    return "Đi trễ";
  }
  if (normalized === "VANG CO PHEP") {
    return "Vắng có phép";
  }
  if (normalized === "VANG") {
    return "Vắng";
  }
  return "";
}
function WW_removeVietnameseAccents_(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}
