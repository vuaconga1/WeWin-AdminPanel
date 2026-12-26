import "server-only";
import {
  deskOriginalFileName,
  extractCallInfo,
  formatDeskMessageBody,
  looksLikeProtocolGarbage,
} from "@/lib/zalo-desk/message-body";
import {
  mergeDeskMessageMeta,
  type DeskEcardKind,
  type DeskMessageMeta,
  type DeskQuoteMeta,
} from "@/lib/zalo-desk/message-meta";
import { stickerCdnUrl } from "@/lib/zalo-desk/sticker-url";
import { parseZaloMessageStyles } from "@/lib/zalo-desk/text-styles";

export type ParsedDeskMedia = {
  body: string;
  mediaType?: string;
  mediaUrl?: string;
  /** Page-preview image for a link card. Not the file being shared. */
  thumbUrl?: string;
  /** Sticker ids for optional enrich / resend. */
  stickerId?: number;
  stickerCateId?: number;
  stickerType?: number;
  meta?: DeskMessageMeta;
};

export { stickerCdnUrl };

function asRecord(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

/** Pull each http(s) URL out of a Zalo field. Phone blobs glue the next URL on with no space. */
export function extractHttpUrls(value: string): string[] {
  const urls: string[] = [];
  for (const chunk of value.split(/(?=https?:\/\/)/i)) {
    const match = chunk.match(/^https?:\/\/[^\s<>"'\\\x00-\x1f|]+/i);
    if (!match) continue;
    const cleaned = match[0]
      .replace(/[),.;]+$/g, "")
      .replace(/(\.(?:jpe?g|png|gif|webp|jxl|avif|bmp|mp4|webm|mov|m4v|pdf))[^/?#\s]+/i, "$1");
    if (URL.canParse(cleaned)) urls.push(cleaned);
  }
  return [...new Set(urls)];
}

function isImageUrl(url: string): boolean {
  return /\.(?:jpe?g|png|gif|webp|jxl|avif|bmp)(?:$|[?#])/i.test(url);
}

function isVideoUrl(url: string): boolean {
  return /\.(?:mp4|webm|mov|m4v)(?:$|[?#])/i.test(url) || /video-stal|\.dlmd\.me\//i.test(url);
}

function chooseUrl(urls: string[], prefer: "page" | "image" | "video"): string | undefined {
  const image = urls.find(isImageUrl);
  const video = urls.find(isVideoUrl);
  const page = urls.find((url) => !isImageUrl(url) && !isVideoUrl(url));
  if (prefer === "image") return image || page || video;
  if (prefer === "video") return video || image || page;
  return page || image || video;
}

function pickUrl(prefer: "page" | "image" | "video", ...candidates: unknown[]): string | undefined {
  const urls: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate === "string") urls.push(...extractHttpUrls(candidate.trim()));
  }
  return chooseUrl(urls, prefer);
}

/** Zalo often nests real CDN URLs inside `content.params` (JSON string). */
function parseParamsJson(
  raw: unknown,
): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return asRecord(raw);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return asRecord(parsed);
  } catch {
    return null;
  }
}

function normalizeContent(content: unknown): Record<string, unknown> | null {
  if (typeof content === "string") {
    const trimmed = content.trim();
    if (trimmed.startsWith("{")) {
      try {
        return asRecord(JSON.parse(trimmed));
      } catch {
        return null;
      }
    }
    return null;
  }
  return asRecord(content);
}

/** Phone sticker token used by Zalo mobile backups: `[^10601,25594^]`. */
function caretStickerMatch(
  match: RegExpExecArray | null,
): { cateId?: number; stickerId: number } | null {
  if (!match) return null;
  const cateId = Number(match[1]);
  const stickerId = Number(match[2]);
  if (!Number.isSafeInteger(stickerId) || stickerId <= 0) return null;
  return {
    cateId: Number.isSafeInteger(cateId) ? cateId : undefined,
    stickerId,
  };
}

function parseCaretSticker(
  value: string,
): { cateId?: number; stickerId: number } | null {
  return caretStickerMatch(/^\[?\^(\d+)\s*,\s*(\d+)\^\]?$/.exec(value.trim()));
}

/** BinNet / framed phone blobs can wrap the same `[^cate,eid^]` token. */
export function findCaretSticker(
  value: string,
): { cateId?: number; stickerId: number } | null {
  return parseCaretSticker(value) ?? caretStickerMatch(/\[\^(\d+)\s*,\s*(\d+)\^\]/.exec(value));
}

/** Phone / legacy sticker payloads: `["10601,25594"]`, `[10601, 25594]`, or `[^10601,25594^]`. */
function parseStickerTuple(
  content: unknown,
): { cateId?: number; stickerId: number } | null {
  let parts: unknown[] | null = null;
  if (Array.isArray(content)) {
    parts = content;
  } else if (typeof content === "string") {
    const trimmed = content.trim();
    const caret = parseCaretSticker(trimmed);
    if (caret) return caret;
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) parts = parsed;
      } catch {
        return null;
      }
    }
  }
  if (!parts || !parts.length || parts.length > 2) return null;
  if (!parts.every(part => /^(?:\d+|\d+\s*,\s*\d+)$/.test(String(part).trim()))) return null;

  const first = parts[0];
  if (typeof first === "string" && first.includes(",")) {
    const [a, b] = first.split(",").map((s) => Number(s.trim()));
    if (Number.isFinite(b) && b > 0) {
      return {
        cateId: Number.isFinite(a) ? a : undefined,
        stickerId: b,
      };
    }
  }

  if (parts.length >= 2) {
    const cateId = Number(parts[0]);
    const stickerId = Number(parts[1]);
    if (Number.isFinite(stickerId) && stickerId > 0) {
      return {
        cateId: Number.isFinite(cateId) ? cateId : undefined,
        stickerId,
      };
    }
  }

  const only = Number(parts[0]);
  if (Number.isFinite(only) && only > 0) return { stickerId: only };
  return null;
}

// Keep the envelope (text/link layout) and the attached media separate when
// looking for URLs. Some Zalo messages serialize either layer as JSON.
function attachmentRecords(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 4) return [];
  if (typeof value === "string") {
    if (!/^[{\[]/.test(value.trim())) return [];
    try {
      return attachmentRecords(JSON.parse(value), depth + 1);
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) {
    return value.slice(0, 12).flatMap(item => attachmentRecords(item, depth + 1));
  }
  const record = asRecord(value);
  if (!record) return [];
  return [record, ...[
    record.attachment, record.attach, record.attachments, record.content,
    record.params, record.media, record.data, record.photo, record.image, record.video,
  ].flatMap(value => attachmentRecords(value, depth + 1))];
}

function attachedVisualType(record: Record<string, unknown>): string | undefined {
  const kind = [record.msgType, record.action, record.type, record.mimeType, record.mime_type]
    .filter(value => typeof value === "string").join(" ");
  if (/gif/i.test(kind)) return "chat.gif";
  if (record.videoUrl || record.video_url || /video/i.test(kind)) return "chat.video.msg";
  if (record.photoUrl || record.imageUrl || record.image_url || /photo|image/i.test(kind)) return "chat.photo";
  const url = pickAttachmentUrl(record, false, false, "image");
  if (url && isImageUrl(url)) return "chat.photo";
  if (url && /\.gif(?:[?#]|$)/i.test(url)) return "chat.gif";
  if (url && /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url)) return "chat.video.msg";
}

function fieldText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim() && !looksLikeProtocolGarbage(value)) {
      return value.trim().slice(0, 8000);
    }
  }
  return "";
}

function pickAttachmentUrl(
  obj: Record<string, unknown> | null,
  allowThumbnail = true,
  nested = true,
  prefer: "page" | "image" | "video" = "page",
): string | undefined {
  if (!obj) return undefined;
  const sources = nested ? attachmentRecords(obj) : [obj];
  // A video or document thumbnail is never a playable/downloadable source.
  for (const key of [
    "videoUrl", "video_url", "fileUrl", "file_url", "downloadUrl", "originalUrl",
    "oriUrl", "rawUrl", "hdUrl", "hd_url", "hd", "normalUrl", "photoUrl",
    "imageUrl", "image_url", "original_url", "src_url",
    "srcUrl", "streamUrl", "href", "url", "src", "m3u8",
    ...(allowThumbnail ? ["thumbUrl", "thumb_url", "thumb"] : []),
  ]) {
    const fieldPrefer = /video|stream|m3u8/i.test(key) ? "video" : prefer;
    for (const source of sources) {
      const url = pickUrl(fieldPrefer, source?.[key]);
      if (url) return url;
    }
  }
  return undefined;
}

export function linkContent(
  url: string,
  title?: unknown,
  message?: unknown,
  thumb?: unknown,
): ParsedDeskMedia {
  const text = fieldText(message);
  const label = fieldText(title);
  const lines = [text];
  if (!text.includes(url)) lines.push(url);
  if (label && label !== url && !text.split("\n").includes(label)) lines.push(label);
  const thumbUrl = pickUrl("image", thumb);
  return {
    body: lines.filter(Boolean).join("\n"),
    mediaType: "link",
    mediaUrl: url,
    ...(thumbUrl && thumbUrl !== url ? { thumbUrl } : {}),
  };
}

function inferMsgTypeFromContent(
  msgType: string,
  obj: Record<string, unknown> | null,
  content: unknown,
): string {
  if (msgType && msgType !== "webchat") return msgType;
  if (parseStickerTuple(content)) return "chat.sticker";
  if (!obj) return "";
  const action = String(obj.action ?? "").toLowerCase();
  const type = String(obj.type ?? "").toLowerCase();
  if (action.includes("link") || type.includes("link")) return "chat.link";
  if (obj.stickerId || obj.sticker_id || action.includes("sticker") || type.includes("sticker")) {
    return "chat.sticker";
  }
  if (action.includes("video") || type.includes("video")) return "chat.video.msg";
  if (
    action.includes("photo") ||
    action.includes("image") ||
    type.includes("photo") ||
    type.includes("image")
  ) {
    return "chat.photo";
  }
  if (action.includes("gif") || type.includes("gif")) return "chat.gif";
  if (
    action.includes("file") ||
    type.includes("file") ||
    typeof obj.fileSize === "number" ||
    typeof obj.fileName === "string"
  ) {
    return "share.file";
  }
  if (action.includes("voice") || type.includes("voice")) return "chat.voice";
  if (
    action.includes("misscall") ||
    action.includes("missedcall") ||
    type.includes("misscall") ||
    (typeof obj.callId === "string" && obj.callId) ||
    typeof obj.calltype === "number"
  ) {
    return "chat.recommended";
  }
  if (pickAttachmentUrl(obj, false)) {
    if (obj.href && (obj.desc || obj.description || obj.title) && !obj.width && !obj.height &&
        !/\.(?:jpe?g|gif|png|webp|jxl|mp4|webm)(?:[?#]|$)/i.test(String(obj.href))) return "chat.link";
    if (typeof obj.duration === "number" || paramsLooksVideo(obj)) {
      return "chat.video.msg";
    }
    return "chat.photo";
  }
  return "";
}

function paramsLooksVideo(obj: Record<string, unknown>): boolean {
  const params = parseParamsJson(obj.params);
  return Boolean(
    params?.videoUrl ||
      params?.streamUrl ||
      params?.m3u8 ||
      params?.duration,
  );
}

function stickerIdFromHref(url: string | undefined): number | undefined {
  const match = url ? /[?&]eid=(\d+)/i.exec(url) : null;
  if (!match) return undefined;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function stickerResult(
  stickerId: number,
  cateId?: number,
  type?: number,
  mediaUrl?: string,
): ParsedDeskMedia {
  return {
    body: "[Sticker]",
    mediaType: "sticker",
    mediaUrl:
      mediaUrl ||
      (stickerId > 0 ? stickerCdnUrl(stickerId) : undefined),
    stickerId,
    stickerCateId: cateId,
    stickerType: type,
  };
}

function callMediaResult(
  contentText: string,
  msgType?: string,
): ParsedDeskMedia | null {
  const call = extractCallInfo(contentText, msgType);
  if (!call) return null;
  return { body: call.label, mediaType: "call" };
}

function jsonValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

function firstSticker(params: Record<string, unknown> | null): {
  stickerId?: number;
  cateId?: number;
  stickerType?: number;
} {
  if (!params) return {};
  const actions = Array.isArray(params.actions) ? params.actions : [];
  for (const action of actions) {
    const row = asRecord(action);
    const data = asRecord(jsonValue(row?.data)) ?? row;
    const list = Array.isArray(data?.stickerList) ? data.stickerList : [];
    const first = asRecord(list[0]) ?? data;
    const stickerId = Number(first?.id ?? first?.stickerId);
    if (Number.isSafeInteger(stickerId) && stickerId > 0) {
      const cateId = Number(first?.catId ?? first?.cateId ?? data?.catId);
      const stickerType = Number(first?.type ?? 0);
      return {
        stickerId,
        cateId: Number.isFinite(cateId) ? cateId : undefined,
        stickerType: Number.isFinite(stickerType) ? stickerType : undefined,
      };
    }
  }
  return {};
}

function ecardKind(title: string, description: string, href: string): DeskEcardKind {
  const blob = `${title} ${description} ${href}`.toLowerCase();
  if (/sinh nhật|lời chúc|birthday/.test(blob)) return "birthday";
  if (/kết bạn|lời chào|newfriend|friend/.test(blob)) return "friend";
  return "generic";
}

function looksLikeEcard(
  msgType: string,
  obj: Record<string, unknown> | null,
): boolean {
  if (msgType === "chat.ecard") return true;
  if (!obj) return false;
  const href = String(obj.href ?? "");
  const description = String(obj.description ?? obj.desc ?? "");
  return /ecard/i.test(href) || /hãy gửi lời (chúc|chào)/i.test(description);
}

function parseSpecialDeskMessage(
  msgType: string,
  content: unknown,
): ParsedDeskMedia | null {
  const outer = normalizeContent(content) ?? asRecord(content);
  const params = parseParamsJson(outer?.params);
  const fields = outer ? { ...params, ...outer } : params;

  if (looksLikeEcard(msgType, fields)) {
    const title = fieldText(fields?.title);
    const msgObj = asRecord(fields?.msg) ?? asRecord(params?.msg);
    const description = fieldText(
      fields?.description,
      fields?.desc,
      typeof fields?.msg === "string" ? fields.msg : undefined,
      msgObj?.vi,
      msgObj?.en,
      params?.previewTxt,
    );
    const href = pickUrl("image", fields?.href, fields?.thumb, fields?.url);
    const thumb = pickUrl("image", fields?.thumb, fields?.thumbUrl);
    const sticker = firstSticker(params ?? fields);
    const kind = ecardKind(title, description, String(fields?.href ?? ""));
    return {
      body: description || title || (kind === "birthday" ? "Hãy gửi lời chúc tốt đẹp!" : "Thiệp Zalo"),
      mediaType: "ecard",
      mediaUrl: href,
      thumbUrl: thumb && thumb !== href ? thumb : undefined,
      meta: {
        ecard: {
          kind,
          title: title || (kind === "birthday" ? "Sinh nhật" : kind === "friend" ? "Kết bạn" : "Thiệp Zalo"),
          description: description || "",
          ...sticker,
        },
      },
    };
  }

  if (msgType === "chat.location.new" || fields?.latitude != null || fields?.lat != null) {
    const lat = Number(fields?.latitude ?? fields?.lat ?? params?.latitude ?? params?.lat);
    const lng = Number(fields?.longitude ?? fields?.lng ?? fields?.lon ?? params?.longitude ?? params?.lng);
    const address = fieldText(fields?.description, fields?.title, fields?.address, params?.address);
    if (msgType === "chat.location.new" || (Number.isFinite(lat) && Number.isFinite(lng))) {
      return {
        body: address || "Vị trí",
        mediaType: "location",
        mediaUrl: pickUrl("image", fields?.thumb, fields?.href),
        meta: {
          location: {
            lat: Number.isFinite(lat) ? lat : undefined,
            lng: Number.isFinite(lng) ? lng : undefined,
            address: address || undefined,
          },
        },
      };
    }
  }

  if (msgType === "chat.doodle") {
    return {
      body: "[Hình vẽ]",
      mediaType: "doodle",
      mediaUrl: pickUrl("image", fields?.href, fields?.thumb, fields?.url),
    };
  }

  const card = parseParamsJson(fields?.msgInfo);
  const contactUid = fieldText(
    card?.contactUid != null ? String(card.contactUid) : "",
    fields?.contactUid != null ? String(fields.contactUid) : "",
    params?.contactUid != null ? String(params.contactUid) : "",
  );
  const contactAction = String(fields?.action ?? params?.action ?? "").toLowerCase();
  const qrCodeUrl = pickUrl("image", fields?.qrCodeUrl, params?.qrCodeUrl, card?.qrCodeUrl);
  if (
    contactUid ||
    qrCodeUrl ||
    contactAction.includes("recommened.user") ||
    contactAction.includes("recommended.user")
  ) {
    const name = fieldText(fields?.title, fields?.dName, fields?.displayName, params?.name);
    const phone = fieldText(fields?.phone, fields?.phoneNumber, params?.phone, card?.phone);
    return {
      body: name || "Danh thiếp",
      mediaType: "contact",
      mediaUrl: pickUrl("image", fields?.avatar, fields?.thumb, fields?.href),
      thumbUrl: qrCodeUrl,
      meta: { contact: { uid: contactUid || undefined, name: name || undefined, phone: phone || undefined } },
    };
  }

  const accountNumber = fieldText(
    fields?.numAccBank, fields?.bank_number, fields?.accountNumber, params?.numAccBank, params?.bank_number,
  );
  if (accountNumber || fields?.binBank != null || params?.binBank != null) {
    const bankName = fieldText(fields?.bankName, fields?.bank_name, params?.bankName, params?.bank_name);
    const accountName = fieldText(fields?.nameAccBank, fields?.accountName, params?.nameAccBank);
    return {
      body: [bankName, accountNumber].filter(Boolean).join(" · ") || "Thẻ ngân hàng",
      mediaType: "bank",
      mediaUrl: pickUrl("image", fields?.bank_logo, fields?.thumb),
      meta: {
        bank: {
          bankName: bankName || undefined,
          accountNumber: accountNumber || undefined,
          accountName: accountName || undefined,
        },
      },
    };
  }

  if (msgType === "chat.webcontent") {
    const title = fieldText(fields?.title, fields?.description);
    const href = pickUrl("page", fields?.href, fields?.url);
    return {
      body: title || href || "Nội dung web",
      mediaType: "webcontent",
      mediaUrl: href,
      thumbUrl: pickUrl("image", fields?.thumb, fields?.thumbUrl),
    };
  }

  if (msgType === "chat.list.action") {
    const rawItems = Array.isArray(content)
      ? content
      : Array.isArray(outer?.items)
        ? outer.items
        : Array.isArray(params)
          ? params
          : outer
            ? [outer]
            : [];
    const items = rawItems.slice(0, 8).flatMap((item) => {
      const row = asRecord(item);
      const title = fieldText(row?.title, row?.description);
      if (!title) return [];
      return [{
        title,
        description: fieldText(row?.description) || undefined,
        href: pickUrl("page", row?.href, row?.url),
        thumb: pickUrl("image", row?.thumb, row?.thumbUrl),
      }];
    });
    return {
      body: items[0]?.title || "Tin OA",
      mediaType: "oa",
      mediaUrl: items[0]?.href,
      thumbUrl: items[0]?.thumb,
      meta: { oa: { items } },
    };
  }

  return null;
}

export function parseDeskQuote(quote: unknown): DeskQuoteMeta | undefined {
  const row = asRecord(quote);
  if (!row) return undefined;
  const body = fieldText(row.msg, row.content, row.body) || "[Tin nhắn]";
  const zaloMsgId = row.globalMsgId != null ? String(row.globalMsgId) : row.msgId != null ? String(row.msgId) : undefined;
  const cliMsgId = row.cliMsgId != null ? String(row.cliMsgId) : undefined;
  return {
    body: body.slice(0, 4000),
    zaloMsgId: zaloMsgId && zaloMsgId !== "0" ? zaloMsgId : undefined,
    cliMsgId: cliMsgId && cliMsgId !== "0" ? cliMsgId : undefined,
    fromId: row.ownerId != null ? String(row.ownerId) : row.uidFrom != null ? String(row.uidFrom) : undefined,
    fromName: fieldText(row.fromD, row.fromName, row.dName) || undefined,
  };
}

/** Parse a live/history Zalo payload, including quote metadata. */
export function parseDeskInbound(data: {
  msgType?: string;
  content?: unknown;
  quote?: unknown;
  propertyExt?: unknown;
  textProperties?: unknown;
}): ParsedDeskMedia {
  const parsed = parseDeskMessageContent(data);
  const quote = parseDeskQuote(data.quote);
  const styles = parseZaloMessageStyles(data, parsed.body.length);
  const extra = {
    ...(quote ? { quote } : {}),
    ...(styles.length > 0 ? { styles } : {}),
  };
  if (!quote && styles.length === 0) return parsed;
  return { ...parsed, meta: mergeDeskMessageMeta(parsed.meta, extra) ?? parsed.meta };
}

/**
 * Normalize zca-js message payload (live listener or history) into lean desk fields.
 */
export function parseDeskMessageContent(data: {
  msgType?: string;
  content?: unknown;
}): ParsedDeskMedia {
  const rawMsgType = data.msgType ?? "";
  const content = data.content;
  const outer = normalizeContent(content);
  const special = parseSpecialDeskMessage(rawMsgType, content);
  if (special) return special;
  const records = attachmentRecords(outer ?? content);
  const poll = records.find(r => r.poll_id || r.pollId);
  if (rawMsgType === "group.poll" || poll) {
    const id = Number(poll?.poll_id ?? poll?.pollId ?? outer?.id);
    const question = fieldText(poll?.question, poll?.title, outer?.question, outer?.title);
    const label = Number.isSafeInteger(id) && id > 0 ? `Bình chọn #${id}` : "Bình chọn";
    if (question || label !== "Bình chọn") return { body: question ? `${label}: ${question}` : label };
  }
  // Explicit visual data can sit inside webchat and recommendation envelopes.
  // Link previews can contain thumbnail images of the destination page.
  // A link message only becomes visual if it carries an explicit attachment.
  const isLink = rawMsgType === "chat.link" || rawMsgType === "share.link" ||
    /link/i.test(String(outer?.action ?? outer?.type ?? ""));
  const candidates = isLink
    ? [outer?.attachment, outer?.attach, outer?.attachments, outer?.photo, outer?.image, outer?.video]
        .flatMap(value => attachmentRecords(value))
    : records.filter(record => record !== outer);
  const attachment = candidates.find(record =>
    attachedVisualType(record) && pickAttachmentUrl(record, false));
  const visualRecord = attachment ?? outer;
  const inferredVisual = visualRecord && attachedVisualType(visualRecord);
  const generic = !rawMsgType || ["webchat", "chat.recommended", "chat.link", "share.link"].includes(rawMsgType);
  const classified = generic && attachment ? inferredVisual : undefined;
  const obj = outer && { ...parseParamsJson(outer.attachment), ...outer };
  const fields = parseParamsJson(obj?.params);
  const direct = typeof content === "string" && !/\s/.test(content.trim()) ? pickUrl("page", content) : undefined;
  const caption = fieldText(outer?.caption, outer?.msg, outer?.text,
    ...records.flatMap(record => [record.caption, record.msg, record.text]),
    outer?.description, outer?.desc, fields?.description, obj?.title, fields?.title);
  const msgType = classified || inferMsgTypeFromContent(rawMsgType, obj, content);
  const mediaSource = classified || !outer ? attachment ?? obj : obj;
  const envelopeLink = classified && pickUrl("page", outer?.link, outer?.href);
  const visualCaption = envelopeLink && envelopeLink !== pickAttachmentUrl(mediaSource, false) &&
    !caption.includes(envelopeLink)
    ? [caption, envelopeLink].filter(Boolean).join("\n") : caption;

  // Missed / voice / video call (live recommended or phone ZDB dumps).
  if (
    msgType === "chat.recommended" ||
    (typeof content === "string" &&
      (looksLikeProtocolGarbage(content) || /misscall/i.test(content)))
  ) {
    const probe =
      typeof content === "string"
        ? content
        : obj
          ? JSON.stringify(obj)
          : "";
    const callParsed = callMediaResult(probe, msgType || "chat.recommended");
    if (callParsed) return callParsed;
  }
  if (obj) {
    const fromObj = callMediaResult(JSON.stringify(obj), msgType);
    if (fromObj) return fromObj;
  }

  if (["chat.link", "share.link", "chat.recommended"].includes(msgType)) {
    const url = pickUrl("page", obj?.href, fields?.href, obj?.url, fields?.url, obj?.link, obj?.src, obj?.src_url, direct);
    if (url && !isImageUrl(url)) {
      const thumb = pickUrl("image", obj?.thumb, fields?.thumb, obj?.thumbUrl, fields?.thumbUrl, fields?.src);
      const title = fieldText(obj?.title, fields?.title, fields?.mediaTitle);
      const note = fieldText(obj?.msg, fields?.msg, obj?.caption);
      const description = fieldText(obj?.description, obj?.desc, fields?.description, fields?.desc);
      const parsed = linkContent(url, title, note && note !== url ? note : undefined, thumb);
      const link = {
        ...(title ? { title } : {}),
        ...(description && description !== note ? { description } : {}),
      };
      return Object.keys(link).length ? { ...parsed, meta: { link } } : parsed;
    }
  }

  if (msgType === "chat.sticker") {
    const params = parseParamsJson(obj?.params);
    const scalar = typeof content === "string" || typeof content === "number"
      ? String(content).trim() : "";
    const url = pickUrl("image", obj?.stickerWebpUrl, obj?.stickerUrl, params?.stickerWebpUrl,
      params?.stickerUrl, pickAttachmentUrl(obj, true, true, "image"), scalar);
    const fromObj = Number(obj?.stickerId ?? obj?.sticker_id ?? params?.stickerId ??
      params?.sticker_id ?? obj?.id ?? params?.id ?? scalar);
    if (Number.isSafeInteger(fromObj) && fromObj > 0) {
      const cateId = Number(obj?.cateId ?? obj?.catId ?? obj?.cate_id);
      const type = Number(obj?.type ?? 0);
      return stickerResult(
        fromObj,
        Number.isFinite(cateId) ? cateId : undefined,
        Number.isFinite(type) ? type : undefined,
        url,
      );
    }
    const tuple = parseStickerTuple(/^\d+,\d+$/.test(scalar) ? [scalar] : content)
      ?? parseStickerTuple(obj?.params)
      ?? parseStickerTuple(params?.params)
      ?? (typeof content === "string" ? findCaretSticker(content) : null)
      ?? (typeof obj?.params === "string" ? findCaretSticker(obj.params) : null);
    if (tuple) {
      return stickerResult(tuple.stickerId, tuple.cateId, undefined, url);
    }
    const hrefId = stickerIdFromHref(url);
    if (hrefId) return stickerResult(hrefId, undefined, undefined, url);
    return { body: "[Sticker]", mediaType: "sticker", mediaUrl: url };
  }

  if (msgType === "chat.photo" || msgType === "chat.gif") {
    return {
      body: visualCaption || (msgType === "chat.gif" ? "[GIF]" : "[Image]"),
      mediaType: msgType === "chat.gif" ? "gif" : "image",
      mediaUrl: pickAttachmentUrl(mediaSource, true, true, "image") || direct,
    };
  }

  if (msgType === "chat.video.msg" || msgType === "chat.video") {
    return {
      body: visualCaption || "[Video]",
      mediaType: "video",
      mediaUrl: pickAttachmentUrl(mediaSource, false, true, "video") || direct,
    };
  }

  if (msgType === "share.file" || msgType === "chat.file") {
    const mediaUrl = pickAttachmentUrl(obj, false) || direct;
    const rawName = fieldText(obj?.fileName, fields?.fileName, obj?.file_name, fields?.file_name,
      obj?.name, fields?.name, obj?.title, fields?.title);
    const name = rawName ? deskOriginalFileName(rawName) : "";
    const note = fieldText(outer?.caption, outer?.msg, outer?.text, fields?.caption, fields?.msg);
    const label = name || (note ? "[File]" : caption || "[File]");
    const body = note && note !== label ? label + "\n" + note : label;
    return { body, mediaType: "file", mediaUrl };
  }

  if (msgType === "chat.voice") {
    return { body: "[Voice]", mediaType: "voice", mediaUrl: pickAttachmentUrl(obj, false) || direct };
  }

  // Bare sticker tuple without msgType (common in phone ZDB).
  const bareSticker = parseStickerTuple(content);
  if (bareSticker) {
    return stickerResult(bareSticker.stickerId, bareSticker.cateId);
  }

  const pageHref = pickUrl("page", obj?.href, fields?.href, obj?.url, fields?.url, obj?.link, direct);
  if (pageHref && !isImageUrl(pageHref) && !isVideoUrl(pageHref)) {
    const label = fieldText(obj?.title, fields?.title, fields?.mediaTitle);
    const note = fieldText(obj?.msg, obj?.caption, obj?.description, fields?.desc);
    const thumb = pickUrl("image", obj?.thumb, fields?.thumb, obj?.thumbUrl, fields?.thumbUrl);
    return linkContent(pageHref, label, note && note !== label ? note : undefined, thumb);
  }

  if (caption) return { body: caption };
  if (typeof content === "string") {
    const trimmed = content.trim();
    const callParsed = callMediaResult(trimmed, msgType);
    if (callParsed) return callParsed;
    const salvaged = salvageMedia(trimmed);
    if (salvaged) return salvaged;
    // Avoid storing raw JSON blobs / id arrays as the human preview.
    if (
      (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
      trimmed.length > 2
    ) {
      return { body: "[media]" };
    }
    if (looksLikeProtocolGarbage(trimmed)) {
      const formatted = formatDeskMessageBody(trimmed, msgType);
      return { body: formatted.display };
    }
    return { body: content };
  }
  if (obj && typeof obj.msg === "string") {
    const callParsed = callMediaResult(obj.msg, msgType);
    if (callParsed) return callParsed;
    return { body: obj.msg };
  }
  if (obj && typeof obj.title === "string" && obj.title.trim()) {
    return { body: obj.title.trim() };
  }
  const salvaged = salvageMedia(typeof content === "string" ? content : obj ? JSON.stringify(obj) : "");
  return salvaged ?? { body: "[media]" };
}

/** Last resort when Zalo sent a blob instead of a typed message. */
function salvageMedia(raw: string): ParsedDeskMedia | null {
  const urls = extractHttpUrls(raw);
  if (!urls.length) return null;
  const page = urls.find((url) => !isImageUrl(url) && !isVideoUrl(url));
  const image = urls.find(isImageUrl);
  if (page) return linkContent(page, undefined, undefined, image);
  if (image) return { body: "[Image]", mediaType: "image", mediaUrl: image };
  const video = urls.find(isVideoUrl);
  if (video) return { body: "[Video]", mediaType: "video", mediaUrl: video };
  return null;
}
