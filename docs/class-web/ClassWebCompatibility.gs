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

function AIFB_parseStrictMinitestScore_(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !isNaN(value.getTime())) {
    return null;
  }

  const text = cwText_(value).replace(",", ".");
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
  let digits = cwText_(phone).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.indexOf("84") === 0) digits = "0" + digits.slice(2);
  if (digits.length !== 10 || digits.charAt(0) !== "0") return "";
  return "84" + digits.slice(1);
}
function WW_normalizeAttendanceStatus_(value) {
  const normalized = WW_removeVietnameseAccents_(cwText_(value))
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
