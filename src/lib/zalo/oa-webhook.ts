import { formatOaReactionNotice } from "@/lib/zalo/reactions";

/** Parse Official OA webhook payloads into ingest / status actions. */

export type OaAttachment = {
  type?: string;
  payload?: {
    url?: string;
    thumbnail?: string;
    id?: string;
    name?: string;
    size?: string | number;
    type?: string;
    description?: string;
    checksum?: string;
    coordinates?: { latitude?: string | number; longitude?: string | number };
  };
};

export type OaWebhookPayload = {
  app_id?: string;
  event_name?: string;
  timestamp?: string;
  oa_id?: string;
  source?: string;
  sender?: { id?: string; admin_id?: string };
  recipient?: { id?: string };
  follower?: { id?: string };
  info?: {
    name?: string;
    phone?: string;
    user_dob?: string;
    gender?: string;
    address?: string;
    city?: string;
    district?: string;
    ward?: string;
    full_address?: {
      user_city?: string;
      user_ward?: string;
      user_district?: string;
      user_address?: string;
    };
  };
  message?: {
    msg_id?: string;
    msg_ids?: string[];
    text?: string;
    quote_msg_id?: string;
    quote_message_id?: string;
    react_icon?: string;
    attachments?: OaAttachment[];
    delivery_time?: string;
  };
};

export type OaIngestDraft = {
  oaId: string;
  userId: string;
  text: string;
  direction: "inbound" | "outbound" | "system";
  mediaType: string | null;
  mediaUrl: string | null;
  mediaName: string | null;
  mediaSize: number | null;
  quoteZaloMsgId: string | null;
  payload: Record<string, unknown> | null;
};

export type OaWebhookAction =
  | { kind: "ingest"; draft: OaIngestDraft }
  | { kind: "seen"; oaId: string; userId: string; msgIds: string[] }
  | { kind: "delivered"; oaId: string; userId: string; msgIds: string[] }
  | {
      kind: "react";
      oaId: string;
      userId: string;
      msgId: string;
      icon: string;
      from: "customer" | "oa";
    }
  | { kind: "follow"; oaId: string; userId: string; following: boolean }
  | { kind: "chatnow"; oaId: string; userId: string }
  | {
      kind: "submit_info";
      oaId: string;
      userId: string;
      info: NonNullable<OaWebhookPayload["info"]>;
    }
  | { kind: "ignore" };

function firstAttachment(
  attachments: OaAttachment[] | undefined,
  type: string,
): OaAttachment | null {
  if (!Array.isArray(attachments)) return null;
  return (
    attachments.find((a) => (a.type || "").toLowerCase() === type) || null
  );
}

function idsFor(
  payload: OaWebhookPayload,
  inbound: boolean,
  cfgOaId: string,
): { oaId: string; userId: string } | null {
  const userId = (
    (inbound ? payload.sender?.id : payload.recipient?.id) || ""
  ).trim();
  const oaId = (
    (inbound ? payload.recipient?.id : payload.sender?.id) ||
    cfgOaId ||
    ""
  ).trim();
  if (!userId || !oaId) return null;
  return { oaId, userId };
}

function quoteId(payload: OaWebhookPayload): string | null {
  const raw =
    payload.message?.quote_msg_id || payload.message?.quote_message_id || "";
  return raw.trim() || null;
}

function sizeOf(raw: string | number | undefined): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function mediaDraft(
  ids: { oaId: string; userId: string },
  direction: "inbound" | "outbound",
  text: string,
  mediaType: string | null,
  mediaUrl: string | null,
  extra?: Partial<OaIngestDraft>,
): OaWebhookAction {
  return {
    kind: "ingest",
    draft: {
      oaId: ids.oaId,
      userId: ids.userId,
      text,
      direction,
      mediaType,
      mediaUrl,
      mediaName: extra?.mediaName ?? null,
      mediaSize: extra?.mediaSize ?? null,
      quoteZaloMsgId: extra?.quoteZaloMsgId ?? null,
      payload: extra?.payload ?? null,
    },
  };
}

export function parseOaWebhook(
  payload: OaWebhookPayload,
  cfgOaId: string,
): OaWebhookAction {
  const eventName = (payload.event_name || "").trim();
  const msg = payload.message;

  if (eventName === "follow" || eventName === "unfollow") {
    const userId = (payload.follower?.id || payload.sender?.id || "").trim();
    const oaId = (payload.oa_id || payload.recipient?.id || cfgOaId || "").trim();
    if (!userId || !oaId) return { kind: "ignore" };
    return {
      kind: "follow",
      oaId,
      userId,
      following: eventName === "follow",
    };
  }

  if (eventName === "user_click_chatnow") {
    const userId = (payload.sender?.id || "").trim();
    const oaId = (payload.recipient?.id || cfgOaId || "").trim();
    if (!userId || !oaId) return { kind: "ignore" };
    return { kind: "chatnow", oaId, userId };
  }

  if (eventName === "user_submit_info") {
    const userId = (payload.sender?.id || "").trim();
    const oaId = (payload.recipient?.id || cfgOaId || "").trim();
    if (!userId || !oaId || !payload.info) return { kind: "ignore" };
    return { kind: "submit_info", oaId, userId, info: payload.info };
  }

  if (eventName === "user_seen_message" || eventName === "user_received_message") {
    const oaId = (payload.sender?.id || cfgOaId || "").trim();
    const userId = (payload.recipient?.id || "").trim();
    const msgIds = Array.isArray(msg?.msg_ids)
      ? msg!.msg_ids!.map((id) => String(id).trim()).filter(Boolean)
      : msg?.msg_id
        ? [msg.msg_id.trim()]
        : [];
    if (!oaId || !userId || msgIds.length === 0) return { kind: "ignore" };
    return {
      kind: eventName === "user_seen_message" ? "seen" : "delivered",
      oaId,
      userId,
      msgIds,
    };
  }

  if (eventName === "user_reacted_message" || eventName === "oa_reacted_message") {
    const inbound = eventName === "user_reacted_message";
    const ids = idsFor(payload, inbound, cfgOaId);
    const msgId = (msg?.msg_id || "").trim();
    const icon = (msg?.react_icon || "").trim();
    if (!ids || !msgId || !icon) return { kind: "ignore" };
    return {
      kind: "react",
      oaId: ids.oaId,
      userId: ids.userId,
      msgId,
      icon,
      from: inbound ? "customer" : "oa",
    };
  }

  const inboundUser = eventName.startsWith("user_send_");
  const outboundOa = eventName.startsWith("oa_send_");
  if (!inboundUser && !outboundOa) return { kind: "ignore" };
  if (!msg) return { kind: "ignore" };

  const ids = idsFor(payload, inboundUser, cfgOaId);
  if (!ids) return { kind: "ignore" };
  const direction = inboundUser ? "inbound" : "outbound";
  const quote = quoteId(payload);

  if (eventName.endsWith("_text")) {
    const text = (msg.text || "").trim();
    if (!text) return { kind: "ignore" };
    return mediaDraft(ids, direction, formatOaReactionNotice(text) || text, null, null, {
      quoteZaloMsgId: quote,
    });
  }

  if (eventName.endsWith("_sticker")) {
    const sticker = firstAttachment(msg.attachments, "sticker");
    const url = (sticker?.payload?.url || "").trim() || null;
    return mediaDraft(ids, direction, "đã gửi sticker", "sticker", url, {
      quoteZaloMsgId: quote,
      payload: sticker?.payload?.id ? { stickerId: sticker.payload.id } : null,
    });
  }

  if (eventName.endsWith("_image") || eventName.endsWith("_gif")) {
    const gif = firstAttachment(msg.attachments, "gif");
    const image = firstAttachment(msg.attachments, "image") || gif;
    const url =
      (image?.payload?.url || image?.payload?.thumbnail || "").trim() || null;
    const isGif = Boolean(gif) || eventName.endsWith("_gif");
    return mediaDraft(
      ids,
      direction,
      isGif ? "đã gửi GIF" : "đã gửi ảnh",
      isGif ? "gif" : "image",
      url,
      { quoteZaloMsgId: quote },
    );
  }

  if (eventName.endsWith("_file") || eventName === "oa_send_list") {
    const file = firstAttachment(msg.attachments, "file");
    if (eventName === "oa_send_list") {
      return mediaDraft(ids, direction, msg.text?.trim() || "đã gửi tin mẫu", "template", null, {
        quoteZaloMsgId: quote,
        payload: { template: true },
      });
    }
    const url = (file?.payload?.url || "").trim() || null;
    const name = (file?.payload?.name || "").trim() || "file";
    return mediaDraft(ids, direction, `đã gửi file ${name}`, "file", url, {
      mediaName: name,
      mediaSize: sizeOf(file?.payload?.size),
      quoteZaloMsgId: quote,
      payload: {
        name,
        type: file?.payload?.type || null,
        checksum: file?.payload?.checksum || null,
      },
    });
  }

  if (eventName.endsWith("_link")) {
    const link = firstAttachment(msg.attachments, "link");
    const url = (link?.payload?.url || msg.text || "").trim();
    const title = (link?.payload?.description || url || "đã gửi liên kết").trim();
    return mediaDraft(ids, direction, title, "link", link?.payload?.thumbnail || url || null, {
      quoteZaloMsgId: quote,
      payload: {
        url,
        description: link?.payload?.description || null,
        thumbnail: link?.payload?.thumbnail || null,
      },
    });
  }

  if (eventName.endsWith("_audio")) {
    const audio =
      firstAttachment(msg.attachments, "audio") ||
      firstAttachment(msg.attachments, "voice");
    const url = (audio?.payload?.url || "").trim() || null;
    return mediaDraft(ids, direction, "đã gửi tin nhắn thoại", "voice", url, {
      quoteZaloMsgId: quote,
    });
  }

  if (eventName.endsWith("_video")) {
    const video = firstAttachment(msg.attachments, "video");
    const url = (video?.payload?.url || video?.payload?.thumbnail || "").trim() || null;
    return mediaDraft(ids, direction, "đã gửi video", "video", url, {
      quoteZaloMsgId: quote,
      payload: { thumbnail: video?.payload?.thumbnail || null },
    });
  }

  if (eventName.endsWith("_location")) {
    const loc = firstAttachment(msg.attachments, "location");
    const lat = loc?.payload?.coordinates?.latitude;
    const lng = loc?.payload?.coordinates?.longitude;
    const text =
      lat != null && lng != null
        ? `đã gửi vị trí (${lat}, ${lng})`
        : "đã gửi vị trí";
    return mediaDraft(ids, direction, text, "location", null, {
      quoteZaloMsgId: quote,
      payload: { latitude: lat ?? null, longitude: lng ?? null },
    });
  }

  if (eventName.endsWith("_business_card")) {
    const card =
      firstAttachment(msg.attachments, "business_card") ||
      firstAttachment(msg.attachments, "contact");
    return mediaDraft(ids, direction, "đã gửi danh thiếp", "business_card", card?.payload?.thumbnail || null, {
      quoteZaloMsgId: quote,
      payload: {
        description: card?.payload?.description || null,
        url: card?.payload?.url || null,
      },
    });
  }

  const fallback = (msg.text || "").trim() || "đã gửi tin nhắn";
  return mediaDraft(
    ids,
    direction,
    formatOaReactionNotice(fallback) || fallback,
    null,
    null,
    { quoteZaloMsgId: quote },
  );
}
