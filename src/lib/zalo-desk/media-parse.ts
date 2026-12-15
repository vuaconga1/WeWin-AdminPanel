import "server-only";
import {
  extractCallInfo,
  formatDeskMessageBody,
  looksLikeProtocolGarbage,
} from "@/lib/zalo-desk/message-body";

export type ParsedDeskMedia = {
  body: string;
  mediaType?: string;
  mediaUrl?: string;
  /** Sticker ids for optional enrich / resend. */
  stickerId?: number;
  stickerCateId?: number;
  stickerType?: number;
};

/** Public Zalo CDN used by Zalo Web for sticker webp preview. */
export function stickerCdnUrl(stickerId: number | string, size = 130): string {
  return `https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${encodeURIComponent(String(stickerId))}&size=${size}`;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function pickUrl(...candidates: unknown[]): string | undefined {
  for (const c of candidates) {
    if (typeof c === "string" && /^https?:\/\//i.test(c.trim())) {
      return c.trim();
    }
  }
  return undefined;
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

/** Phone / legacy sticker payloads: `["10601,25594"]` or `[10601, 25594]`. */
function parseStickerTuple(
  content: unknown,
): { cateId?: number; stickerId: number } | null {
  let parts: unknown[] | null = null;
  if (Array.isArray(content)) {
    parts = content;
  } else if (typeof content === "string") {
    const trimmed = content.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) parts = parsed;
      } catch {
        return null;
      }
    }
  }
  if (!parts || parts.length === 0) return null;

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

function pickAttachmentUrl(
  obj: Record<string, unknown> | null,
): string | undefined {
  if (!obj) return undefined;
  const params = parseParamsJson(obj.params);
  return pickUrl(
    obj.hdUrl,
    obj.normalUrl,
    obj.oriUrl,
    obj.fileUrl,
    obj.href,
    obj.thumbUrl,
    obj.thumb,
    obj.url,
    obj.src,
    obj.photoUrl,
    obj.videoUrl,
    obj.streamUrl,
    obj.m3u8,
    params?.hdUrl,
    params?.hd,
    params?.rawUrl,
    params?.normalUrl,
    params?.oriUrl,
    params?.fileUrl,
    params?.href,
    params?.thumbUrl,
    params?.thumb,
    params?.url,
    params?.src,
    params?.photoUrl,
    params?.videoUrl,
    params?.streamUrl,
    params?.m3u8,
  );
}

function inferMsgTypeFromContent(
  msgType: string,
  obj: Record<string, unknown> | null,
  content: unknown,
): string {
  if (msgType) return msgType;
  if (parseStickerTuple(content)) return "chat.sticker";
  if (!obj) return "";
  const action = String(obj.action ?? "").toLowerCase();
  const type = String(obj.type ?? "").toLowerCase();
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
  if (pickAttachmentUrl(obj)) {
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

/**
 * Normalize zca-js message payload (live listener or history) into lean desk fields.
 */
export function parseDeskMessageContent(data: {
  msgType?: string;
  content?: unknown;
}): ParsedDeskMedia {
  const rawMsgType = data.msgType ?? "";
  const content = data.content;
  const obj = normalizeContent(content);
  const msgType = inferMsgTypeFromContent(rawMsgType, obj, content);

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

  if (msgType === "chat.sticker") {
    const fromObj =
      obj &&
      Number(obj.id ?? obj.stickerId ?? obj.sticker_id);
    if (Number.isFinite(fromObj) && (fromObj as number) > 0) {
      const cateId = Number(obj?.cateId ?? obj?.catId ?? obj?.cate_id);
      const type = Number(obj?.type ?? 0);
      return stickerResult(
        fromObj as number,
        Number.isFinite(cateId) ? cateId : undefined,
        Number.isFinite(type) ? type : undefined,
        pickAttachmentUrl(obj),
      );
    }
    const tuple = parseStickerTuple(content);
    if (tuple) {
      return stickerResult(tuple.stickerId, tuple.cateId);
    }
    return { body: "[Sticker]", mediaType: "sticker" };
  }

  if (msgType === "chat.photo" || msgType === "chat.gif") {
    const mediaUrl = pickAttachmentUrl(obj);
    const title =
      typeof obj?.title === "string" && obj.title.trim() ? obj.title.trim() : null;
    return {
      body: title || (msgType === "chat.gif" ? "[GIF]" : "[Image]"),
      mediaType: msgType === "chat.gif" ? "gif" : "image",
      mediaUrl,
    };
  }

  if (msgType === "chat.video.msg" || msgType === "chat.video") {
    const mediaUrl = pickAttachmentUrl(obj);
    const title =
      typeof obj?.title === "string" && obj.title.trim() ? obj.title.trim() : null;
    return {
      body: title || "[Video]",
      mediaType: "video",
      mediaUrl,
    };
  }

  if (msgType === "share.file") {
    const mediaUrl = pickAttachmentUrl(obj);
    const title =
      typeof obj?.title === "string" && obj.title.trim()
        ? obj.title.trim()
        : typeof obj?.fileName === "string" && obj.fileName.trim()
          ? obj.fileName.trim()
          : "[File]";
    return {
      body: title,
      mediaType: "file",
      mediaUrl,
    };
  }

  if (msgType === "chat.voice") {
    const mediaUrl = pickAttachmentUrl(obj);
    return {
      body: "[Voice]",
      mediaType: "voice",
      mediaUrl,
    };
  }

  // Bare sticker tuple without msgType (common in phone ZDB).
  const bareSticker = parseStickerTuple(content);
  if (bareSticker) {
    return stickerResult(bareSticker.stickerId, bareSticker.cateId);
  }

  if (typeof content === "string") {
    const trimmed = content.trim();
    const callParsed = callMediaResult(trimmed, msgType);
    if (callParsed) return callParsed;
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
  return { body: "[media]" };
}
