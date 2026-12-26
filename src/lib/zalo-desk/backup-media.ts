import "server-only";
import { looksLikeProtocolGarbage } from "./message-body";
import { extractHttpUrls, findCaretSticker, parseDeskMessageContent, type ParsedDeskMedia } from "./media-parse";
import { stickerCdnUrl } from "./sticker-url";

const backupKinds: Record<number, string> = {
  2: "chat.photo", 3: "chat.photo", 4: "chat.photo", 5: "chat.video.msg",
  6: "chat.voice", 10: "chat.sticker", 19: "chat.photo", 22: "share.file",
  23: "chat.photo", 31: "chat.voice", 32: "chat.photo", 36: "chat.sticker",
  38: "chat.recommended", 44: "chat.video.msg", 46: "share.file", 49: "chat.gif",
};

function decode(value: string): unknown {
  const raw = value.trim();
  if (!raw) return "";
  try {
    if (/^[{\[]/.test(raw)) return JSON.parse(raw);
  } catch {
    // Binary attachment columns can contain a JSON envelope inside framing bytes.
  }
  if (looksLikeProtocolGarbage(raw) || /[\x01-\x08\x0e-\x1f]/.test(raw)) {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        // Some versions only embed the URL as a length-delimited string.
      }
    }
  }
  return raw;
}

export function parseBackupMedia(
  code: number,
  text: string,
  attachments: string[],
  columns: Record<string, string>,
): ParsedDeskMedia {
  const primary = decode(text);
  const fields: Record<string, unknown> = {};
  const urls: string[] = [];
  let sticker: ParsedDeskMedia | undefined;

  function collect(value: unknown, depth = 0) {
    if (depth > 3 || !value) return;
    if (Array.isArray(value)) {
      const tuple = parseDeskMessageContent({ content: value });
      if (tuple.stickerId) sticker = tuple;
      else for (const part of value.slice(0, 12)) collect(part, depth + 1);
    } else if (typeof value === "string") {
      const tuple = parseDeskMessageContent({ content: value });
      if (tuple.stickerId) {
        sticker = tuple;
        return;
      }
      const embedded = findCaretSticker(value);
      if (embedded) {
        sticker = {
          body: "[Sticker]",
          mediaType: "sticker",
          mediaUrl: stickerCdnUrl(embedded.stickerId),
          stickerId: embedded.stickerId,
          stickerCateId: embedded.cateId,
        };
        return;
      }
      const matches = extractHttpUrls(value.replaceAll("\\/", "/"));
      if (matches.length) urls.push(...matches.slice(0, 6));
    } else if (typeof value === "object") {
      const obj = value as Record<string, unknown>;
      for (const key of ["content", "attachment", "attach", "attachments", "data", "params", "media", "image", "photo", "video"]) {
        const child = obj[key];
        if (child) collect(typeof child === "string" ? decode(child) : child, depth + 1);
      }
      for (const [key, entry] of Object.entries(obj)) {
        if (entry != null && entry !== "" && key !== "__proto__") fields[key] = entry;
      }
    }
  }

  for (const part of attachments) collect(decode(part));
  if (typeof primary !== "string" || looksLikeProtocolGarbage(primary)) collect(primary);
  for (const [key, value] of Object.entries(columns)) {
    if (value && value !== "0") fields[key] = value;
  }
  if (sticker && (code === 0 || code === 10 || code === 36)) return sticker;
  const hint = String(fields.action ?? "") + " " + String(fields.type ?? "") + " " + String(fields.msgType ?? "");
  const imageUrl = urls.find((url) => /\.(?:jpe?g|png|gif|webp|jxl|avif|bmp)(?:$|[?#])/i.test(url));
  const source = String(fields.videoUrl || fields.imageUrl || fields.photoUrl || fields.hdUrl || fields.hd_url || fields.fileUrl || fields.src_url || fields.href ||
    fields.url || imageUrl || urls[0] || "");
  let msgType = backupKinds[code] ?? "";
  if (String(fields.msgType ?? "") === "chat.ecard" || /ecard/i.test(hint) ||
      /hãy gửi lời (chúc|chào)/i.test(String(fields.description ?? fields.desc ?? ""))) {
    msgType = "chat.ecard";
  } else if (/misscall/i.test(hint) || fields.callId) msgType = "chat.recommended";
  else if (/sticker/i.test(hint) || fields.stickerId || fields.sticker_id) msgType = "chat.sticker";
  else if (/file/i.test(hint) || code === 46 || code === 22) msgType = "share.file";
  else if (/video/i.test(hint) || fields.videoUrl || /\.(mp4|webm|mov|m4v)([?#]|$)/i.test(source)) msgType = "chat.video.msg";
  else if (fields.imageUrl || fields.photoUrl || /photo|image/i.test(hint) || /\.(webp|jpe?g|png|bmp|jxl|avif)([?#]|$)/i.test(source)) msgType = "chat.photo";
  else if (/gif/i.test(hint) || /\.gif([?#]|$)/i.test(source)) msgType = "chat.gif";
  else if (fields.latitude != null || fields.lat != null || /location/i.test(hint)) msgType = "chat.location.new";
  else if (/doodle/i.test(hint)) msgType = "chat.doodle";
  else if (fields.contactUid || fields.qrCodeUrl) msgType = "chat.recommended";
  else if (fields.numAccBank || fields.bank_number || fields.binBank) msgType = "chat.recommended";
  else if (/link/i.test(hint) || fields.link) msgType = "chat.link";
  else if ((fields.fileName || fields.file_name) && !msgType) msgType = "share.file";

  const plain = typeof primary === "string" && !looksLikeProtocolGarbage(primary) &&
    !/^[{\[]/.test(primary) ? primary : "";
  if (!msgType && plain && !fields.pollId && !fields.poll_id && !fields.href && !fields.url && !fields.fileUrl && !fields.videoUrl) {
    return parseDeskMessageContent({ content: plain });
  }
  if (msgType === "chat.sticker" && !fields.stickerId && !fields.sticker_id && !fields.id) {
    return parseDeskMessageContent({ msgType, content: primary });
  }
  if (!fields.url && !fields.href) {
    if (imageUrl && msgType !== "chat.video.msg") fields.url = imageUrl;
    else if (urls.length) fields.url = urls[0];
    else if (/^https?:\/\/[^\s]+$/i.test(plain)) fields.url = plain;
  }
  if (plain && plain !== fields.url && !/^\d+$/.test(plain)) {
    fields.msg ??= plain;
  }
  if (!Object.keys(fields).length && !msgType) return parseDeskMessageContent({ content: primary });
  return parseDeskMessageContent({ msgType, content: fields });
}
