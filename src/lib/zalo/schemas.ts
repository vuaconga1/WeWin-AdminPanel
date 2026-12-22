import { z } from "zod";

export const zaloReplyBodySchema = z.object({
  text: z
    .string({ error: "EMPTY_TEXT" })
    .trim()
    .min(1, "EMPTY_TEXT")
    .max(2000, "TEXT_TOO_LONG"),
  quoteMessageId: z.string().trim().max(80).optional(),
});

export const zaloConversationIdSchema = z
  .string()
  .trim()
  .min(1, "CONVERSATION_ID_REQUIRED")
  .max(64, "CONVERSATION_ID_INVALID");

export const zaloConversationsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  unreadOnly: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  take: z.coerce.number().int().min(1).max(100).optional().default(50),
});

/** Thread page — latest N, or older than `before` ISO timestamp. */
export const zaloMessagesQuerySchema = z.object({
  before: z.string().trim().max(40).optional(),
  take: z.coerce.number().int().min(1).max(80).optional().default(80),
  refreshProfile: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
});

export const zaloSendMediaMetaSchema = z.object({
  caption: z.string().trim().max(2000).optional(),
});

export const zaloHistorySyncBodySchema = z.object({
  mode: z.enum(["recent", "full"]).optional().default("recent"),
});

export const zaloStickerBodySchema = z.object({
  stickerId: z.string().trim().min(8).max(40),
});

export const zaloReactBodySchema = z.object({
  messageId: z.string().trim().min(1).max(80),
  icon: z.string().trim().min(1).max(20),
});

export const zaloRequestInfoBodySchema = z.object({
  title: z.string().trim().min(1).max(100),
  subtitle: z.string().trim().min(1).max(500),
  imageUrl: z.string().trim().url().max(500),
});

export const zaloListTemplateBodySchema = z.object({
  elements: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(100),
        subtitle: z.string().trim().max(500).optional(),
        imageUrl: z.string().trim().max(500).optional(),
        url: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(5),
  buttons: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(100),
        type: z.enum([
          "oa.open.url",
          "oa.open.phone",
          "oa.open.sms",
          "oa.query.show",
          "oa.query.hide",
        ]),
        payload: z.string().trim().max(1000).optional(),
        url: z.string().trim().max(500).optional(),
        phone: z.string().trim().max(20).optional(),
        content: z.string().trim().max(160).optional(),
      }),
    )
    .max(5)
    .optional(),
});

export const zaloProfilePatchSchema = z.object({
  userAlias: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  address: z.string().trim().max(200).optional(),
  sharedName: z.string().trim().max(120).optional(),
  userDob: z.string().trim().max(20).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const zaloTagBodySchema = z.object({
  tagName: z.string().trim().min(1).max(80),
  remove: z.boolean().optional(),
});

export const zaloZbsSendBodySchema = z.object({
  templateId: z.string().trim().min(1).max(80),
  templateData: z.record(z.string(), z.string()).default({}),
  channel: z.enum(["uid", "phone"]).optional().default("uid"),
});
