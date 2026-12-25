import { z } from "zod";
import {
  HR_POSITION_OPTIONS,
  HR_TEAM_OPTIONS,
  HEX_COLOR_RE,
  normalizeHrPosition,
  normalizeHrTeams,
} from "@/lib/workspace/constants";

const hrTeamsSchema = z
  .array(z.enum(HR_TEAM_OPTIONS))
  .max(HR_TEAM_OPTIONS.length)
  .default([])
  .transform((values) => normalizeHrTeams(values));

const hrPositionSchema = z
  .string()
  .trim()
  .max(160)
  .default("")
  .transform((value) => normalizeHrPosition(value))
  .pipe(z.union([z.literal(""), z.enum(HR_POSITION_OPTIONS)]));

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(128);

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "INVALID_DATE")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, "INVALID_DATE");

export const saveTeamSchema = z.object({
  id: z.string().trim().max(64).optional().or(z.literal("")),
  updated: z.string().trim().max(64).optional().or(z.literal("")),
  name: z.string().trim().min(1).max(100),
  leader: emailSchema,
});

export const deleteTeamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const projectBgColorSchema = z
  .string()
  .trim()
  .max(7)
  .nullish()
  .transform((value) => {
    const raw = (value || "").trim();
    if (!raw) return "";
    return raw.startsWith("#") ? raw.toUpperCase() : `#${raw.toUpperCase()}`;
  })
  .refine((value) => value === "" || HEX_COLOR_RE.test(value), {
    message: "INVALID_COLOR",
  });

export const saveProjectSchema = z
  .object({
    id: z.string().trim().max(64).optional().or(z.literal("")),
    updated: z.string().trim().max(64).optional().or(z.literal("")),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(""),
    bgColor: projectBgColorSchema,
    /** Legacy: workspace team id. Prefer `teamName` (Team HR / workspace team name). */
    teamId: z.string().trim().max(64).optional().or(z.literal("")),
    teamName: z.string().trim().max(100).optional().or(z.literal("")),
    notificationTeams: hrTeamsSchema,
    people: z.array(emailSchema).max(100).default([]),
    start: isoDateSchema,
    due: isoDateSchema,
  })
  .refine((v) => !!(v.teamId || v.teamName), {
    message: "Vui lòng chọn team.",
    path: ["teamName"],
  })
  .refine((v) => v.start <= v.due, { message: "DUE_BEFORE_START", path: ["due"] });

export const saveTaskSchema = z
  .object({
    id: z.string().trim().max(64).optional().or(z.literal("")),
    updated: z.string().trim().max(64).optional().or(z.literal("")),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(""),
    /** Legacy: workspace team id. Prefer `teamName` (Team HR / workspace team name). */
    teamId: z.string().trim().max(64).optional().or(z.literal("")),
    /** Team HR name (or existing workspace team name); resolved server-side. */
    teamName: z.string().trim().max(100).optional().or(z.literal("")),
    projectId: z.string().trim().max(64).optional().or(z.literal("")),
    parentId: z.string().trim().max(64).optional().or(z.literal("")),
    status: z.enum(["todo", "doing", "blocked", "done"]).optional(),
    notificationTeams: hrTeamsSchema,
    dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().or(z.literal("")),
    priority: z.enum(["normal", "high", "urgent"]),
    assignees: z.array(emailSchema).max(100).default([]),
    start: isoDateSchema,
    due: isoDateSchema,
  })
  .refine((v) => v.assignees.length > 0 || v.notificationTeams.length > 0, {
    message: "Vui lòng chọn nhân sự hoặc phòng ban nhận việc.",
    path: ["assignees"],
  })
  .refine((v) => v.start <= v.due, { message: "DUE_BEFORE_START", path: ["due"] });

export const updateTaskStatusSchema = z.object({
  status: z.enum(["todo", "doing", "blocked", "done"]),
  updated: z.string().trim().min(1).max(64),
  action: z.enum(["set_status", "submit", "approve", "return"]).optional(),
  note: z.string().trim().max(2000).optional().default(""),
});

export const saveStaffSchema = z.object({
  id: z.string().trim().max(64).optional().or(z.literal("")),
  email: emailSchema,
  fullName: z.string().trim().min(1).max(160),
  position: hrPositionSchema,
  hrTeams: hrTeamsSchema,
  active: z.boolean().default(true),
});

export const deleteStaffSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

/** Self-service profile on Team & nhân sự (cannot change email). */
export const updateMyHrProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(160),
  position: hrPositionSchema,
  hrTeams: hrTeamsSchema,
});

export const saveRecordBodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("teams"), record: saveTeamSchema }),
  z.object({ kind: z.literal("projects"), record: saveProjectSchema }),
  z.object({ kind: z.literal("tasks"), record: saveTaskSchema }),
]);

/** Lean description fetch for editor/detail (board omits Text fields). */
export const workspaceDescriptionQuerySchema = z.object({
  kind: z.enum(["tasks", "projects"]),
  id: z.string().trim().min(1).max(64),
});

export function firstZodMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "INVALID_INPUT";
  if (issue.message === "DUE_BEFORE_START") {
    return "Hạn hoàn thành phải từ ngày bắt đầu trở đi.";
  }
  if (issue.message === "INVALID_DATE") {
    return "Ngày bắt đầu hoặc hạn hoàn thành không hợp lệ.";
  }
  if (issue.message === "INVALID_COLOR") {
    return "Mã màu không hợp lệ. Vui lòng nhập theo dạng #RRGGBB (ví dụ: #DBEAFE).";
  }
  return issue.message || "INVALID_INPUT";
}
