import { z } from "zod";

export const zaloReplyBodySchema = z.object({
  text: z
    .string({ error: "EMPTY_TEXT" })
    .trim()
    .min(1, "EMPTY_TEXT")
    .max(2000, "TEXT_TOO_LONG"),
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
