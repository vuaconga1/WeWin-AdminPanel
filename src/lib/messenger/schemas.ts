import { z } from "zod";

export const messengerPageCreateSchema = z.object({
  pageId: z.string().trim().regex(/^\d{5,32}$/),
  pageAccessToken: z.string().trim().min(20).max(2000),
  name: z.string().trim().max(120).optional(),
});

export const messengerConversationsQuerySchema = z.object({
  pageId: z.string().cuid(),
  take: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const messengerMessagesQuerySchema = z.object({
  take: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const messengerSendSchema = z.object({
  text: z.string().trim().min(1).max(2000),
});
