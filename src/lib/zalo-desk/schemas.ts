import { z } from "zod";
import { EVERYONE_UID } from "./mentions";
import {
  DESK_TEXT_MAX_STYLES,
  DESK_TEXT_TOTAL_LIMIT,
} from "@/lib/zalo-desk/split-text";

export const zaloDeskAccountIdSchema = z.string().cuid();

export const createAccountBodySchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
});

export const grantsPutBodySchema = z.object({
  userIds: z.array(z.string().cuid()).max(100),
});

export const conversationsQuerySchema = z.object({
  accountId: z.string().cuid(),
  take: z.coerce.number().int().min(1).max(300).optional().default(200),
  q: z.string().trim().max(120).optional(),
  /** ISO time. When set, return only rows with prisma updatedAt greater than this. */
  since: z
    .string()
    .max(40)
    .optional()
    .refine((value) => value == null || !Number.isNaN(Date.parse(value)), {
      message: "INVALID_SINCE",
    }),
});

export const messagesQuerySchema = z.object({
  take: z.coerce.number().int().min(1).max(100).optional().default(50),
  before: z.string().datetime().optional(),
});

const sendQuoteSchema = z.object({
  msgId: z.string().trim().min(1).max(64),
  cliMsgId: z.string().trim().min(1).max(64),
  fromId: z.string().trim().min(1).max(64),
  body: z.string().trim().min(1).max(4000),
  sentAt: z.string().datetime(),
});

const deskTextStyleSchema = z.enum([
  "b",
  "i",
  "u",
  "s",
  "c_db342e",
  "c_f27806",
  "c_f7b503",
  "c_15a85f",
  "f_13",
  "f_18",
  "lst_1",
  "lst_2",
  "ind_$",
]);

export const sendTextStyleSchema = z.object({
  start: z.number().int().nonnegative(),
  len: z.number().int().positive().max(DESK_TEXT_TOTAL_LIMIT),
  st: deskTextStyleSchema,
  indentSize: z.number().int().min(1).max(8).optional(),
});

export const sendTextBodySchema = z.object({
  // Keep interior spaces so chunk offsets, styles, and mentions stay aligned.
  text: z.string().min(1).max(DESK_TEXT_TOTAL_LIMIT).refine((value) => value.trim().length > 0),
  mentions: z.array(z.object({
    uid: z.union([z.literal(EVERYONE_UID), z.string().regex(/^[1-9]\d{0,19}$/)]),
    pos: z.number().int().nonnegative(),
    len: z.number().int().min(2).max(121),
  })).max(50).optional(),
  styles: z.array(sendTextStyleSchema).max(DESK_TEXT_MAX_STYLES).optional(),
  quote: sendQuoteSchema.optional(),
}).refine(({ text, mentions }) => mentions?.every(({ uid, pos, len }, index) =>
  (uid !== EVERYONE_UID || /^@(all|mọi người)$/iu.test(text.slice(pos, pos + len))) &&
  text[pos] === "@" && pos + len <= text.length &&
  (index === 0 || pos >= mentions[index - 1].pos + mentions[index - 1].len)
) ?? true).refine(({ text, styles }) =>
  styles?.every(({ start, len, st, indentSize }) =>
    start + len <= text.length && (st !== "ind_$" || indentSize == null || indentSize >= 1)
  ) ?? true,
);

const messageActionBaseSchema = z.object({
  messageId: z.string().cuid(),
  /** Optional — server resolves/merges from DB when omitted or partial. */
  msgId: z.string().trim().min(1).max(64).optional().nullable(),
  cliMsgId: z.string().trim().min(1).max(64).optional().nullable(),
});

export const messageActionBodySchema = z.discriminatedUnion("action", [
  messageActionBaseSchema.pick({ messageId: true }).extend({ action: z.literal("checkReaction") }),
  messageActionBaseSchema.pick({ messageId: true }).extend({
    action: z.literal("react"),
    icon: z.enum(["LIKE", "HEART", "HAHA", "WOW", "CRY", "ANGRY"]),
  }),
  messageActionBaseSchema.extend({
    action: z.literal("delete"),
    fromId: z.string().trim().min(1).max(64).optional(),
    onlyMe: z.boolean().optional().default(true),
  }),
  messageActionBaseSchema.extend({
    action: z.literal("undo"),
  }),
  messageActionBaseSchema.extend({
    action: z.literal("pin"),
    fromId: z.string().trim().min(1).max(64).optional(),
    fromName: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(4000),
  }),
  messageActionBaseSchema.extend({
    action: z.literal("forward"),
    body: z.string().trim().min(1).max(4000),
    sentAt: z.string().datetime(),
    targetConversationIds: z.array(z.string().cuid()).min(1).max(20),
  }),
]);

export const sendStickerBodySchema = z.object({
  id: z.number().int().positive(),
  cateId: z.number().int().nonnegative(),
  type: z.number().int().nonnegative().optional().default(0),
});

export const stickersQuerySchema = z.object({
  q: z.string().trim().min(1).max(40).optional(),
  cateId: z.coerce.number().int().positive().max(2_000_000_000).optional(),
  take: z.coerce.number().int().min(1).max(48).optional().default(24),
  keywords: z.enum(["1"]).optional(),
});

export const contactsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  stage: z
    .enum(["NEW", "CONTACTED", "INTERESTED", "CONVERTED", "LOST"])
    .optional(),
  tag: z.string().trim().max(40).optional(),
  take: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const createContactBodySchema = z.object({
  zaloUserId: z.string().trim().min(1).max(64),
  displayName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(32).optional().nullable(),
  pipelineStage: z
    .enum(["NEW", "CONTACTED", "INTERESTED", "CONVERTED", "LOST"])
    .optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  ownerUserId: z.string().cuid().optional().nullable(),
  primaryAccountId: z.string().cuid().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const patchContactBodySchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(32).optional().nullable(),
    pipelineStage: z
      .enum(["NEW", "CONTACTED", "INTERESTED", "CONVERTED", "LOST"])
      .optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    ownerUserId: z.string().cuid().optional().nullable(),
    primaryAccountId: z.string().cuid().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "EMPTY_PATCH" });

/** Multipart limits (enforced in route). Images/files 8MB; video up to 25MB. */
export const ZALO_DESK_MAX_MEDIA_BYTES = 8 * 1024 * 1024;
export const ZALO_DESK_MAX_VIDEO_BYTES = 25 * 1024 * 1024;

const zaloUserIdSchema = z.string().trim().min(1).max(64);

export const conversationStoreQuerySchema = z.object({
  mediaType: z.enum(["media", "file", "link"]).optional().default("media"),
  limit: z.coerce.number().int().min(1).max(50).optional().default(24),
  lastId: z.union([z.string().trim().min(1).max(64), z.coerce.number()]).optional(),
});

export const conversationMembersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100).optional().default(1),
  count: z.coerce.number().int().min(1).max(80).optional().default(40),
});

export const friendsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  take: z.coerce.number().int().min(1).max(200).optional().default(100),
});

export const conversationActionBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setUnresolved"), unresolved: z.boolean() }),
  z.object({
    action: z.literal("mute"),
    muted: z.boolean(),
  }),
  z.object({
    action: z.literal("pin"),
    pinned: z.boolean(),
  }),
  z.object({
    action: z.literal("hide"),
    hidden: z.boolean(),
  }),
  z.object({
    action: z.literal("autoDelete"),
    ttl: z.union([
      z.literal(0),
      z.literal(86_400_000),
      z.literal(604_800_000),
      z.literal(1_209_600_000),
    ]),
  }),
  z.object({
    action: z.literal("addMembers"),
    memberIds: z.array(zaloUserIdSchema).min(1).max(50),
  }),
  z.object({
    action: z.literal("removeMembers"),
    memberIds: z.array(zaloUserIdSchema).min(1).max(50),
  }),
  z.object({
    action: z.literal("changeName"),
    name: z.string().trim().min(1).max(100),
  }),
  z.object({
    action: z.literal("setNickname"),
    nickname: z.string().trim().max(100).nullable(),
  }),
  z.object({
    action: z.literal("updateSettings"),
    settings: z
      .object({
        blockName: z.boolean().optional(),
        signAdminMsg: z.boolean().optional(),
        setTopicOnly: z.boolean().optional(),
        enableMsgHistory: z.boolean().optional(),
        joinAppr: z.boolean().optional(),
        lockCreatePost: z.boolean().optional(),
        lockCreatePoll: z.boolean().optional(),
        lockSendMsg: z.boolean().optional(),
        lockViewMember: z.boolean().optional(),
      })
      .refine((v) => Object.keys(v).length > 0, { message: "EMPTY_SETTINGS" }),
  }),
  z.object({
    action: z.literal("addDeputy"),
    memberId: zaloUserIdSchema,
  }),
  z.object({
    action: z.literal("removeDeputy"),
    memberId: zaloUserIdSchema,
  }),
  z.object({
    action: z.literal("leave"),
    silent: z.boolean().optional().default(false),
  }),
  z.object({
    action: z.literal("disperse"),
  }),
  z.object({
    action: z.literal("createReminder"),
    title: z.string().trim().min(1).max(200),
    emoji: z.string().trim().max(8).optional(),
    startTime: z.number().int().positive().optional(),
    repeat: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(),
  }),
  z.object({
    action: z.literal("removeReminder"),
    reminderId: z.string().trim().min(1).max(64),
  }),
  z.object({
    action: z.literal("createNote"),
    title: z.string().trim().min(1).max(500),
    pinAct: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("createPoll"),
    question: z.string().trim().min(1).max(200),
    options: z.array(z.string().trim().min(1).max(100)).min(2).max(20),
    allowMultiChoices: z.boolean().optional(),
    expiredTime: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal("votePoll"),
    pollId: z.number().int().positive(),
    optionIds: z.array(z.number().int().nonnegative()).max(20),
  }),
  z.object({
    action: z.literal("createGroup"),
    name: z.string().trim().min(1).max(100).optional(),
    memberIds: z.array(zaloUserIdSchema).min(1).max(50),
  }),
]);
