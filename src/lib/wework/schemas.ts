import { z } from "zod";
import { MAX_ASSIGNEES, MAX_DELEGATES, MAX_FOLLOWERS } from "@/lib/wework/constants";

export const emailSchema = z.string().trim().toLowerCase().email().max(128);

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "INVALID_DATE")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, "INVALID_DATE");

const optionalDate = isoDateSchema.optional().or(z.literal(""));
const dueTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .optional()
  .or(z.literal(""));

export const idSchema = z.string().trim().min(8).max(64);

export const saveSpaceSchema = z
  .object({
    id: z.string().trim().max(64).optional().or(z.literal("")),
    updated: z.string().trim().max(64).optional().or(z.literal("")),
    kind: z.enum(["department", "project"]),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(4000).default(""),
    start: optionalDate,
    due: optionalDate,
    members: z
      .array(z.object({ email: emailSchema, role: z.enum(["manager", "member"]) }))
      .max(200)
      .default([]),
    reviewEnabled: z.boolean().optional(),
    reviewByAssigner: z.boolean().optional(),
    reviewerEmails: z.array(emailSchema).max(20).optional(),
    reviewSlaHours: z.number().int().min(1).max(720).nullable().optional(),
    allowPercent: z.boolean().optional(),
    membersSeeAll: z.boolean().optional(),
    allowAssigneeEdit: z.boolean().optional(),
    allowDelete: z.boolean().optional(),
    allowFail: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => v.kind !== "project" || (!!v.start && !!v.due), {
    message: "Dự án cần ngày bắt đầu và kết thúc.",
    path: ["due"],
  })
  .refine((v) => !v.start || !v.due || v.start <= v.due, {
    message: "DUE_BEFORE_START",
    path: ["due"],
  });

export const saveListSchema = z.object({
  id: z.string().trim().max(64).optional().or(z.literal("")),
  spaceId: idSchema,
  name: z.string().trim().min(1).max(120),
  closed: z.boolean().optional(),
});

export const reorderListsSchema = z.object({
  spaceId: idSchema,
  ids: z.array(idSchema).min(1).max(80),
});

export const saveTaskSchema = z
  .object({
    id: z.string().trim().max(64).optional().or(z.literal("")),
    updated: z.string().trim().max(64).optional().or(z.literal("")),
    spaceId: idSchema,
    listId: idSchema,
    parentId: z.string().trim().max(64).optional().or(z.literal("")),
    name: z.string().trim().min(1).max(155),
    description: z.string().trim().max(8000).default(""),
    assigneeEmail: emailSchema.optional(),
    assigneeEmails: z.array(emailSchema).max(MAX_ASSIGNEES).default([]),
    assignerEmail: emailSchema.optional(),
    followerEmails: z.array(emailSchema).max(MAX_FOLLOWERS).default([]),
    start: optionalDate,
    due: optionalDate,
    dueTime: dueTimeSchema,
    important: z.boolean().optional(),
    urgent: z.boolean().optional(),
    starred: z.boolean().optional(),
    recurrence: z.enum(["week", "month", "quarter", "year"]).optional().or(z.literal("")),
    dependsOnIds: z.array(idSchema).max(20).default([]),
    customValues: z
      .array(z.object({ fieldId: idSchema, value: z.string().trim().max(2000) }))
      .max(40)
      .default([]),
  })
  .refine((v) => !!(v.assigneeEmail || v.assigneeEmails.length), {
    message: "Cần chọn người nhận việc.",
    path: ["assigneeEmail"],
  })
  .refine((v) => !v.start || !v.due || v.start <= v.due, {
    message: "DUE_BEFORE_START",
    path: ["due"],
  });

export const patchTaskSchema = z.object({
  updated: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(155).optional(),
  description: z.string().trim().max(8000).optional(),
  assigneeEmail: emailSchema.optional(),
  listId: idSchema.optional(),
  start: optionalDate,
  due: optionalDate,
  dueTime: dueTimeSchema,
  important: z.boolean().optional(),
  urgent: z.boolean().optional(),
  starred: z.boolean().optional(),
  progressPercent: z.number().int().min(0).max(100).optional(),
  resultText: z.string().trim().max(8000).optional(),
});

export const taskOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("complete"), updated: z.string().trim().min(1).max(64) }),
  z.object({
    op: z.literal("review"),
    updated: z.string().trim().min(1).max(64),
    accept: z.boolean(),
    note: z.string().trim().max(2000).optional().or(z.literal("")),
  }),
  z.object({ op: z.literal("fail"), updated: z.string().trim().min(1).max(64) }),
  z.object({ op: z.literal("reopen"), updated: z.string().trim().min(1).max(64) }),
  z.object({
    op: z.literal("followers"),
    emails: z.array(emailSchema).max(MAX_FOLLOWERS),
  }),
  z.object({
    op: z.literal("comment"),
    body: z.string().trim().min(1).max(4000),
  }),
  z.object({
    op: z.literal("checklist"),
    title: z.string().trim().min(1).max(160),
  }),
  z.object({
    op: z.literal("checklist-item"),
    checklistId: idSchema,
    title: z.string().trim().min(1).max(200),
    assigneeEmail: emailSchema.optional().or(z.literal("")),
  }),
  z.object({
    op: z.literal("toggle-item"),
    itemId: idSchema,
    done: z.boolean(),
  }),
  z.object({
    op: z.literal("duplicate"),
    spaceId: idSchema.optional(),
    listId: idSchema.optional(),
  }),
  z.object({
    op: z.literal("fields"),
    values: z.array(z.object({ fieldId: idSchema, value: z.string().trim().max(2000) })).max(40),
  }),
  z.object({
    op: z.literal("depend"),
    dependsOnId: idSchema,
  }),
]);

export const myTasksQuerySchema = z.object({
  scope: z.enum(["assigned", "assigned-by", "following", "visible-in-spaces"]).default("assigned"),
  groupBy: z.enum(["due", "status", "start", "assigner", "assignee", "space"]).default("due"),
  q: z.string().trim().max(120).optional().or(z.literal("")),
  status: z.enum(["", "open", "review", "done", "failed", "overdue"]).optional().or(z.literal("")),
  spaceId: z.string().trim().max(64).optional().or(z.literal("")),
  cursor: z.string().trim().max(80).optional().or(z.literal("")),
});

export const spaceTasksQuerySchema = z.object({
  view: z.enum(["list", "kanban", "gantt", "calendar", "stream", "period"]).default("list"),
  listId: z.string().trim().max(64).optional().or(z.literal("")),
  q: z.string().trim().max(120).optional().or(z.literal("")),
  status: z.string().trim().max(20).optional().or(z.literal("")),
  cursor: z.string().trim().max(80).optional().or(z.literal("")),
  from: optionalDate,
  to: optionalDate,
});

export const saveFieldSchema = z.object({
  id: z.string().trim().max(64).optional().or(z.literal("")),
  spaceId: idSchema,
  name: z.string().trim().min(1).max(80),
  type: z.enum(["text", "number", "date", "select"]),
  options: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  forResult: z.boolean().optional(),
});

export const saveViewSchema = z.object({
  id: z.string().trim().max(64).optional().or(z.literal("")),
  name: z.string().trim().min(1).max(80),
  layout: z.enum(["table", "gantt", "calendar"]).default("table"),
  scope: z.enum(["assigned", "assigned-by", "following", "visible-in-spaces"]),
  groupBy: z.enum(["due", "status", "start", "assigner", "assignee", "space"]).default("due"),
  filters: z.record(z.string(), z.string()).default({}),
});

export const saveDelegatesSchema = z.object({
  emails: z.array(emailSchema).max(MAX_DELEGATES),
});

export const saveTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  spaceId: idSchema,
});

export const applyTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
});

export const importTasksSchema = z.object({
  spaceId: idSchema,
  listId: idSchema,
  csv: z.string().min(1).max(200_000),
});

export function firstZodMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "INVALID_INPUT";
  if (issue.message === "DUE_BEFORE_START") return "Hạn hoàn thành phải từ ngày bắt đầu trở đi.";
  if (issue.message === "INVALID_DATE") return "Ngày không hợp lệ.";
  return issue.message || "INVALID_INPUT";
}
