/**
 * Client-safe helpers for Zalo Desk message bodies.
 * Phone ZDB / legacy blobs often mix UTF-8 text with binary protocol fragments
 * (e.g. recommended.misscall JSON). Keep labels human-readable for UI + storage.
 */

import type { ZaloDeskMessageDto } from "./realtime-events";

/** Older Desk imports retained the friendship event as plain text. */
export function deskFriendNotice(
  message: Pick<ZaloDeskMessageDto, "body" | "direction" | "fromName" | "mediaType" | "mediaUrl" | "meta" | "recalled">,
  peerName: string,
) {
  if (message.recalled || message.meta?.quote) return null;
  const card = message.meta?.ecard;
  const typed = message.mediaType === "ecard" && card?.kind === "friend";
  if (typed && card.stickerId) return null;
  if (!typed && (message.direction !== "IN" || message.mediaType || message.mediaUrl)) return null;
  const text = (typed ? card.title : message.body).normalize("NFC").trim().replace(/[.!]$/, "");
  const accepted = "đã đồng ý kết bạn";
  if (typed && text.toLocaleLowerCase("vi") === accepted) return `${peerName} ${accepted}`;
  const match = /^(?:Bạn vừa kết bạn với (.+)|(.+) đã đồng ý kết bạn)$/u.exec(text);
  if (!match) return null;
  const name = (match[1] || match[2]).toLocaleLowerCase("vi");
  // An older notice can use the short name while the conversation now shows the full name.
  const matchesPeer = [peerName, message.fromName].some(raw =>
    ` ${raw.normalize("NFC").trim().toLocaleLowerCase("vi")} `.includes(` ${name} `),
  );
  return typed || matchesPeer ? text : null;
}

export type DeskCallKind = "missed" | "voice" | "video" | "zalo";

export type DeskCallInfo = {
  kind: DeskCallKind;
  durationSec: number;
  label: string;
};

const CONTROL_OR_REPLACEMENT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD]/g;

const PROTOCOL_MARKERS =
  /shouldParseLinkOrContact|sendBubbleMessage|recommene?d\.misscall|misscall|isEnableCallback|callId|calltype/i;

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function callLabel(kind: DeskCallKind, durationSec: number): string {
  if (kind === "missed") return "Cuộc gọi nhỡ";
  const dur = formatDuration(durationSec);
  if (kind === "video") {
    return dur ? `Cuộc gọi video · ${dur}` : "Cuộc gọi video";
  }
  return dur ? `Cuộc gọi thoại · ${dur}` : "Cuộc gọi thoại";
}

function parseEmbeddedCallJson(text: string): {
  durationSec: number;
  calltype: number;
  reason: number;
} | null {
  const match = text.match(
    /\{\s*"isEnableCallback"\s*:\s*\d+\s*,\s*"callId"\s*:\s*"[^"]*"\s*,\s*"reason"\s*:\s*(-?\d+)\s*,\s*"calltype"\s*:\s*(-?\d+)\s*,\s*"duration"\s*:\s*(-?\d+)\s*\}/i,
  );
  if (!match) {
    // Looser fallback when field order differs.
    const callId = /"callId"\s*:\s*"/i.test(text);
    const calltype = text.match(/"calltype"\s*:\s*(-?\d+)/i);
    const duration = text.match(/"duration"\s*:\s*(-?\d+)/i);
    const reason = text.match(/"reason"\s*:\s*(-?\d+)/i);
    if (!callId || !calltype) return null;
    return {
      calltype: Number(calltype[1]),
      durationSec: duration ? Number(duration[1]) : 0,
      reason: reason ? Number(reason[1]) : 0,
    };
  }
  return {
    reason: Number(match[1]),
    calltype: Number(match[2]),
    durationSec: Number(match[3]),
  };
}

/**
 * Detect missed/voice/video call payloads (live JSON, phone ZDB dumps, or labels).
 */
export function extractCallInfo(
  text: string,
  msgType?: string,
): DeskCallInfo | null {
  const raw = text?.trim() ?? "";
  if (!raw && !msgType) return null;

  // Older phone imports kept only the compact duration. Do not parse live text as a call.
  const compact = msgType === "phone-sync" || msgType === "call"
    ? raw.match(/^([01]):([0-5]?\d)$/)
    : null;
  if (compact) {
    const durationSec = Number(compact[1]) * 60 + Number(compact[2]);
    return { kind: "zalo", durationSec, label: `Cuộc gọi Zalo · ${formatDuration(durationSec) || "0:00"}` };
  }
  const stored = raw.match(/^Cuộc gọi (nhỡ|thoại|video|Zalo)(?: · (\d+):([0-5]\d))?$/i);
  if (stored) {
    const type = stored[1].toLowerCase();
    const durationSec = Number(stored[2] || 0) * 60 + Number(stored[3] || 0);
    return {
      kind: type === "nhỡ" ? "missed" : type === "video" ? "video" : type === "zalo" ? "zalo" : "voice",
      durationSec, label: raw,
    };
  }

  const embedded = raw ? parseEmbeddedCallJson(raw) : null;
  // chat.recommended also covers contact cards — require call-specific markers.
  const hasCallMarker =
    Boolean(embedded) ||
    /recommene?d\.misscall/i.test(raw) ||
    /misscall/i.test(raw) ||
    /"callId"\s*:/i.test(raw) ||
    ((msgType ?? "").toLowerCase().includes("recommended") &&
      /"calltype"\s*:/i.test(raw));

  if (!hasCallMarker) return null;

  const durationSec = Math.max(0, embedded?.durationSec ?? 0);
  const calltype = embedded?.calltype ?? 0;
  // Zalo: reason !== 0 / duration 0 typically means missed / declined / cancelled.
  const missed =
    /misscall/i.test(raw) ||
    /\bcuộc gọi nhỡ\b/i.test(raw) ||
    (embedded != null &&
      (embedded.durationSec <= 0 ||
        embedded.reason === 4 ||
        embedded.reason === 5 ||
        embedded.reason === 3));

  let kind: DeskCallKind;
  if (missed) kind = "missed";
  else if (calltype === 1 || /video/i.test(raw)) kind = "video";
  else kind = "voice";

  return {
    kind,
    durationSec,
    label: callLabel(kind, durationSec),
  };
}

/** Binary / protocol dump that should not be shown as a normal chat bubble. */
export function looksLikeProtocolGarbage(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (PROTOCOL_MARKERS.test(t) && (t.includes("{") || t.includes("\uFFFD"))) {
    return true;
  }
  const replacement = (t.match(/\uFFFD/g) ?? []).length;
  if (replacement >= 2) return true;
  if (replacement >= 1 && t.length > 40) return true;
  // High density of non-printable / C1 controls after stripping spaces.
  const controls = (t.match(CONTROL_OR_REPLACEMENT) ?? []).length;
  if (controls >= 3 && controls / Math.max(t.length, 1) > 0.08) return true;
  if (/sendBubbleMessage\d/i.test(t)) return true;
  return false;
}

/** Strip NULs / replacement chars; keep readable text when possible. */
export function scrubDeskBody(text: string): string {
  return text.replace(CONTROL_OR_REPLACEMENT, "").replace(/\s+/g, " ").trim();
}

export type FormattedDeskBody = {
  display: string;
  call: DeskCallInfo | null;
  isJunk: boolean;
};

/**
 * Map a stored body (possibly corrupted) to what the UI should show.
 */
export function formatDeskMessageBody(
  body: string,
  msgType?: string,
): FormattedDeskBody {
  const raw = body ?? "";
  const call = extractCallInfo(raw, msgType);
  if (call) {
    return { display: call.label, call, isJunk: false };
  }

  if (looksLikeProtocolGarbage(raw)) {
    const scrubbed = scrubDeskBody(raw);
    // Prefer a short readable Vietnamese fragment if one survived.
    const vi = scrubbed.match(
      /[A-Za-zÀ-ỹĐđ][A-Za-zÀ-ỹĐđ0-9\s.,!?:;\-_]{2,80}/,
    );
    if (vi && !PROTOCOL_MARKERS.test(vi[0])) {
      return { display: vi[0].trim(), call: null, isJunk: true };
    }
    return { display: "[Tin hệ thống]", call: null, isJunk: true };
  }

  const cleaned = raw.replace(CONTROL_OR_REPLACEMENT, "").trim();
  return {
    display: cleaned || raw.trim(),
    call: null,
    isJunk: false,
  };
}

/** True when a stored body should be replaced by a cleaner re-ingest. */
export function isWeakOrGarbageDeskBody(body: string): boolean {
  const t = body.trim();
  if (!t) return true;
  // Clean call labels are final — do not treat as weak.
  if (
    t === "Cuộc gọi nhỡ" ||
    t.startsWith("Cuộc gọi thoại") ||
    t.startsWith("Cuộc gọi video")
  ) {
    return false;
  }
  if (
    t === "[media]" ||
    t === "[Image]" ||
    t === "[GIF]" ||
    t === "[Video]" ||
    t === "[Sticker]" ||
    t === "[File]" ||
    t === "[Voice]" ||
    t === "[Tin hệ thống]"
  ) {
    return true;
  }
  if (t.startsWith("{") || t.startsWith("[")) return true;
  if (looksLikeProtocolGarbage(t)) return true;
  return false;
}


const DESK_TEMP_FILE_PREFIX =
  /^zalo-desk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i;

/** Drop the temporary upload prefix Desk used to leak into Zalo file names. */
export function deskOriginalFileName(name: string): string {
  const trimmed = name.trim();
  const stripped = trimmed.replace(DESK_TEMP_FILE_PREFIX, "").trim();
  return stripped || trimmed || "Tệp";
}

/** Keep the sender's original file name, minus path separators. */
export function deskUploadFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim();
  return (base || "upload.bin").slice(0, 180);
}

export function splitDeskFileBody(body: string) {
  const newline = body.indexOf("\n");
  const label = newline < 0 ? body : body.slice(0, newline);
  return {
    name: deskOriginalFileName(label.replace(/^\[File\]\s*/i, "").trim() || "Tệp"),
    caption: newline < 0 ? "" : body.slice(newline + 1),
  };
}

/** Conversation list only. Keep captions and the original message body intact. */
export function deskMediaSnippet(body: string, mediaType?: string | null, author = "") {
  const text = body.trim();
  const sender = author ? author + " đã gửi " : "Đã gửi ";
  if (/^\[(?:image|ảnh|hình ảnh)\]$/i.test(text)) return sender + "hình ảnh";
  if (/^\[video\]$/i.test(text)) return sender + "video";
  if (mediaType !== "file" && !/^\[file\](?:\s|$)/i.test(text)) return "";
  const detail = text.replace(/^\[file\]\s*/i, "").replace(/\r?\n/g, " · ").trim();
  return sender + "file" + (detail ? " · " + deskOriginalFileName(detail) : "");
}

/** Use the same saved summary for every row, including the open conversation. */
export function deskConversationSnippet(preview: string, author?: string | null, phoneImport = false) {
  const media = deskMediaSnippet(preview, undefined, author || "");
  if (media) return media;
  if (author && /^Đã gửi (?:hình ảnh|video|file(?: · .*)?)$/u.test(preview)) {
    return author + " đã gửi " + preview.slice("Đã gửi ".length);
  }
  const text = preview === "[Sticker]" ? "Sticker"
    : formatDeskMessageBody(preview, phoneImport ? "phone-sync" : undefined).display;
  return author && text ? author + ": " + text : text;
}
