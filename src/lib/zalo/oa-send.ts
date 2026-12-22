import "server-only";
import { imageSize } from "image-size";
import {
  assertOaCsWindow,
  isOaFileAllowed,
  loadOaSendTarget,
  mapThreadMessage,
  persistOutboundOaMessage,
  THREAD_MESSAGE_SELECT,
  ZALO_OA_FILE_MAX_BYTES,
  ZALO_OA_GIF_MAX_BYTES,
  type ZaloConversationListItem,
  type ZaloThreadMessage,
} from "@/lib/zalo/store";
import { findOaSticker, isOaStickerId } from "@/lib/zalo/oa-stickers";
import { oaData, zaloOaPostJson, zaloOaUpload } from "@/lib/zalo/oa-http";
import { isOaReactIcon, mergeReaction } from "@/lib/zalo/reactions";
import { prisma } from "@/lib/db";
import { publishMessageUpdated } from "@/lib/zalo/realtime";
import { Prisma } from "@prisma/client";

const SEND_CS = "https://openapi.zalo.me/v3.0/oa/message/cs";
const SEND_REACT = "https://openapi.zalo.me/v2.0/oa/message";
const UPLOAD_GIF = "https://openapi.zalo.me/v2.0/oa/upload/gif";
const UPLOAD_FILE = "https://openapi.zalo.me/v2.0/oa/upload/file";
const SEND_TEMPLATE = "https://openapi.zalo.me/v3.0/oa/message/template";
const SEND_ZNS = "https://business.openapi.zalo.me/message/template";

type SendResult = {
  message: ZaloThreadMessage;
  conversation: ZaloConversationListItem;
};

function messageIdOf(json: { data?: unknown }): string | null {
  const data = (json.data || {}) as { message_id?: string };
  return (data.message_id || "").trim() || null;
}

export async function sendZaloGif(opts: {
  conversationId: string;
  bytes: Buffer;
  filename: string;
  caption?: string;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  if (opts.bytes.length <= 0) throw new Error("EMPTY_FILE");
  if (opts.bytes.length > ZALO_OA_GIF_MAX_BYTES) throw new Error("GIF_TOO_LARGE");
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);

  let width = 1;
  let height = 1;
  try {
    const dim = imageSize(new Uint8Array(opts.bytes));
    width = dim.width || 1;
    height = dim.height || 1;
  } catch {
    /* Official API requires width/height; fall back to 1 if unreadable. */
  }

  const upload = await zaloOaUpload(
    UPLOAD_GIF,
    accessToken,
    opts.bytes,
    opts.filename.replace(/[^\w.\-]+/g, "_").slice(0, 80) || "image.gif",
    "image/gif",
  );
  const attachmentId = String(
    (oaData<{ attachment_id?: string; token?: string }>(upload).attachment_id ||
      oaData<{ token?: string }>(upload).token ||
      "") as string,
  ).trim();
  if (!attachmentId) throw new Error("ZALO_UPLOAD_NO_ATTACHMENT");

  const caption = (opts.caption || "").trim().slice(0, 2000);
  const sent = await zaloOaPostJson(SEND_CS, accessToken, {
    recipient: { user_id: conversation.userId },
    message: {
      ...(caption ? { text: caption } : {}),
      attachment: {
        type: "template",
        payload: {
          template_type: "media",
          elements: [
            {
              media_type: "gif",
              attachment_id: attachmentId,
              width,
              height,
            },
          ],
        },
      },
    },
  });

  return persistOutboundOaMessage({
    conversation,
    text: caption || "[GIF]",
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "gif",
  });
}

export async function sendZaloFile(opts: {
  conversationId: string;
  bytes: Buffer;
  mimeType: string;
  filename: string;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  if (opts.bytes.length <= 0) throw new Error("EMPTY_FILE");
  if (opts.bytes.length > ZALO_OA_FILE_MAX_BYTES) throw new Error("FILE_TOO_LARGE");
  if (!isOaFileAllowed(opts.filename, opts.mimeType)) {
    throw new Error("INVALID_FILE_TYPE");
  }
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);

  const safeName =
    opts.filename.replace(/[^\w.\-]+/g, "_").slice(0, 80) || "file.pdf";
  const upload = await zaloOaUpload(
    UPLOAD_FILE,
    accessToken,
    opts.bytes,
    safeName,
    opts.mimeType || "application/octet-stream",
  );
  const token = String(
    (oaData<{ token?: string }>(upload).token || "") as string,
  ).trim();
  if (!token) throw new Error("ZALO_UPLOAD_NO_TOKEN");

  const sent = await zaloOaPostJson(SEND_CS, accessToken, {
    recipient: { user_id: conversation.userId },
    message: {
      attachment: {
        type: "file",
        payload: { token },
      },
    },
  });

  return persistOutboundOaMessage({
    conversation,
    text: `[File] ${opts.filename}`,
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "file",
    mediaName: opts.filename,
    mediaSize: opts.bytes.length,
  });
}

export async function sendZaloSticker(opts: {
  conversationId: string;
  stickerId: string;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  const stickerId = opts.stickerId.trim();
  if (!isOaStickerId(stickerId)) throw new Error("INVALID_STICKER");
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);

  const sent = await zaloOaPostJson(SEND_CS, accessToken, {
    recipient: { user_id: conversation.userId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "media",
          elements: [{ media_type: "sticker", attachment_id: stickerId }],
        },
      },
    },
  });

  const known = findOaSticker(stickerId);
  return persistOutboundOaMessage({
    conversation,
    text: "đã gửi sticker",
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "sticker",
    mediaUrl: known?.url || null,
    payload: { stickerId },
  });
}

export async function reactZaloMessage(opts: {
  conversationId: string;
  messageId: string;
  icon: string;
  agentUserId: string;
}): Promise<ZaloThreadMessage> {
  if (!isOaReactIcon(opts.icon)) throw new Error("INVALID_REACTION");
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);
  const row = await prisma.zaloMessage.findFirst({
    where: {
      conversationId: conversation.id,
      OR: [{ id: opts.messageId }, { zaloMsgId: opts.messageId }],
    },
    select: { id: true, zaloMsgId: true, reactions: true },
  });
  if (!row?.zaloMsgId) throw new Error("MESSAGE_NOT_FOUND");

  await zaloOaPostJson(SEND_REACT, accessToken, {
    recipient: { user_id: conversation.userId },
    sender_action: {
      react_icon: opts.icon,
      react_message_id: row.zaloMsgId,
    },
  });

  const reactions = mergeReaction(row.reactions, {
    icon: opts.icon,
    from: `agent:${opts.agentUserId}`,
  });
  const updated = await prisma.zaloMessage.update({
    where: { id: row.id },
    data: { reactions: reactions as unknown as Prisma.InputJsonValue },
    select: THREAD_MESSAGE_SELECT,
  });
  const message = mapThreadMessage(updated);
  publishMessageUpdated({ conversationId: conversation.id, message });
  return message;
}

export async function sendZaloRequestUserInfo(opts: {
  conversationId: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  const title = opts.title.trim().slice(0, 100);
  const subtitle = opts.subtitle.trim().slice(0, 500);
  const imageUrl = opts.imageUrl.trim();
  if (!title || !subtitle || !imageUrl) throw new Error("INVALID_TEMPLATE");
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);

  const sent = await zaloOaPostJson(SEND_CS, accessToken, {
    recipient: { user_id: conversation.userId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "request_user_info",
          elements: [{ title, subtitle, image_url: imageUrl }],
        },
      },
    },
  });

  return persistOutboundOaMessage({
    conversation,
    text: title,
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "template",
    payload: { templateType: "request_user_info", title, subtitle, imageUrl },
  });
}

export type OaListElement = {
  title: string;
  subtitle?: string;
  imageUrl?: string;
  url?: string;
};

export type OaListButton = {
  title: string;
  type: "oa.open.url" | "oa.open.phone" | "oa.open.sms" | "oa.query.show" | "oa.query.hide";
  payload?: string;
  url?: string;
  phone?: string;
  content?: string;
};

export async function sendZaloListTemplate(opts: {
  conversationId: string;
  elements: OaListElement[];
  buttons?: OaListButton[];
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  const elements = opts.elements.slice(0, 5).map((el, i) => ({
    title: el.title.trim().slice(0, 100),
    subtitle: (el.subtitle || "").trim().slice(0, 500) || undefined,
    image_url: (el.imageUrl || "").trim() || undefined,
    default_action: el.url
      ? { type: "oa.open.url", url: el.url.trim() }
      : undefined,
    ...(i === 0 && !(el.subtitle || "").trim()
      ? { subtitle: el.title.trim().slice(0, 500) }
      : {}),
  }));
  if (elements.length === 0 || !elements[0]?.title) {
    throw new Error("INVALID_TEMPLATE");
  }
  const buttons = (opts.buttons || []).slice(0, 5).map((btn) => {
    if (btn.type === "oa.open.url") {
      return {
        title: btn.title.trim().slice(0, 100),
        type: btn.type,
        payload: { url: (btn.url || btn.payload || "").trim() },
      };
    }
    if (btn.type === "oa.open.phone") {
      return {
        title: btn.title.trim().slice(0, 100),
        type: btn.type,
        payload: { phone_code: (btn.phone || btn.payload || "").trim() },
      };
    }
    if (btn.type === "oa.open.sms") {
      return {
        title: btn.title.trim().slice(0, 100),
        type: btn.type,
        payload: {
          phone_code: (btn.phone || "").trim(),
          content: (btn.content || btn.payload || "").trim(),
        },
      };
    }
    return {
      title: btn.title.trim().slice(0, 100),
      type: btn.type,
      payload: (btn.payload || "").trim().slice(0, 1000),
    };
  });

  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  assertOaCsWindow(conversation);

  const sent = await zaloOaPostJson(SEND_CS, accessToken, {
    recipient: { user_id: conversation.userId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "list",
          elements,
          ...(buttons.length ? { buttons } : {}),
        },
      },
    },
  });

  return persistOutboundOaMessage({
    conversation,
    text: elements[0]!.title,
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "template",
    payload: { templateType: "list", elements, buttons },
  });
}

export async function sendZaloZbsTemplate(opts: {
  conversationId: string;
  templateId: string;
  templateData: Record<string, string>;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  const templateId = opts.templateId.trim();
  if (!templateId) throw new Error("TEMPLATE_REQUIRED");
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  const sent = await zaloOaPostJson(SEND_TEMPLATE, accessToken, {
    user_id: conversation.userId,
    template_id: templateId,
    template_data: opts.templateData,
  });
  return persistOutboundOaMessage({
    conversation,
    text: `[ZBS] ${templateId}`,
    zaloMsgId: messageIdOf(sent),
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "template",
    payload: { templateType: "zbs", templateId, templateData: opts.templateData },
  });
}

export async function sendZaloZns(opts: {
  conversationId: string;
  templateId: string;
  templateData: Record<string, string>;
  agentUserId: string;
  agentName: string;
}): Promise<SendResult> {
  const { conversation, accessToken } = await loadOaSendTarget(opts.conversationId);
  const row = await prisma.zaloConversation.findUnique({
    where: { id: conversation.id },
    select: { phone: true },
  });
  const phone = normalizeVnPhone(row?.phone || "");
  if (!phone) throw new Error("PHONE_REQUIRED");
  const tracking = `oa${Date.now()}`.slice(0, 48);
  const sent = await zaloOaPostJson(SEND_ZNS, accessToken, {
    phone,
    template_id: opts.templateId.trim(),
    template_data: opts.templateData,
    tracking_id: tracking,
  });
  const msgId =
    messageIdOf(sent) ||
    String((sent as { msg_id?: string }).msg_id || "").trim() ||
    null;
  return persistOutboundOaMessage({
    conversation,
    text: `[ZNS] ${opts.templateId}`,
    zaloMsgId: msgId,
    agentUserId: opts.agentUserId,
    agentName: opts.agentName,
    mediaType: "template",
    payload: {
      templateType: "zns",
      templateId: opts.templateId,
      phone,
      trackingId: tracking,
    },
  });
}

export function normalizeVnPhone(raw: string): string | null {
  const digits = raw.replace(/\D+/g, "");
  if (!digits) return null;
  if (digits.startsWith("84") && digits.length >= 10) return digits;
  if (digits.startsWith("0") && digits.length >= 9) return `84${digits.slice(1)}`;
  if (digits.length >= 9) return digits;
  return null;
}
