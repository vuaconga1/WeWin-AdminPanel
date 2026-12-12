import "server-only";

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
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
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
function parseParamsBag(
  raw: unknown,
): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object") return asRecord(raw);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return asRecord(JSON.parse(trimmed));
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

function pickAttachmentUrl(
  obj: Record<string, unknown> | null,
): string | undefined {
  if (!obj) return undefined;
  const params = parseParamsBag(obj.params);
  return pickUrl(
    obj.hdUrl,
    obj.normalUrl,
    obj.oriUrl,
    obj.fileUrl,
    obj.href,
    obj.thumbUrl,
    obj.thumb,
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
  );
}

/**
 * Normalize zca-js message payload (live listener or history) into lean desk fields.
 */
export function parseDeskMessageContent(data: {
  msgType?: string;
  content?: unknown;
}): ParsedDeskMedia {
  const msgType = data.msgType ?? "";
  const content = data.content;
  const obj = normalizeContent(content);

  if (msgType === "chat.sticker" && obj) {
    const stickerId = Number(obj.id ?? obj.stickerId ?? obj.sticker_id);
    const cateId = Number(obj.cateId ?? obj.catId ?? obj.cate_id);
    const type = Number(obj.type ?? 0);
    const mediaUrl =
      pickAttachmentUrl(obj) ||
      (Number.isFinite(stickerId) && stickerId > 0
        ? stickerCdnUrl(stickerId)
        : undefined);
    return {
      body: "[Sticker]",
      mediaType: "sticker",
      mediaUrl,
      stickerId: Number.isFinite(stickerId) ? stickerId : undefined,
      stickerCateId: Number.isFinite(cateId) ? cateId : undefined,
      stickerType: Number.isFinite(type) ? type : undefined,
    };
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

  if (typeof content === "string") {
    return { body: content };
  }
  if (obj && typeof obj.msg === "string") {
    return { body: obj.msg };
  }
  return { body: "[media]" };
}
