import { z } from "zod";
import {
  STATUSES_NEED_NOTE,
  TICKET_BRANCHES,
  TICKET_OWNERS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_SYSTEMS,
  TICKET_TEAMS,
} from "@/lib/tickets/constants";

/** Shared by API + client forms. Messages are machine-readable error codes. */

const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "DATE_INVALID");

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "DATE_INVALID")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
    );
  }, "DATE_INVALID");

const teamSchema = z.enum(TICKET_TEAMS, { error: "TEAM_INVALID" });
const branchSchema = z.enum(TICKET_BRANCHES, { error: "BRANCH_INVALID" });
const prioritySchema = z.enum(TICKET_PRIORITIES, {
  error: "PRIORITY_INVALID",
});
const statusSchema = z.enum(TICKET_STATUSES, { error: "STATUS_INVALID" });
const systemSchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z
    .string({ error: "SYSTEM_REQUIRED" })
    .min(1, "SYSTEM_REQUIRED")
    .pipe(z.enum(TICKET_SYSTEMS, { error: "SYSTEM_INVALID" })),
);

export const bugCreateSchema = z.object({
  title: z
    .string({ error: "TITLE_REQUIRED" })
    .trim()
    .min(1, "TITLE_REQUIRED")
    .max(160, "TITLE_TOO_LONG"),
  system: systemSchema,
  team: teamSchema,
  branch: branchSchema,
  priority: prioritySchema,
  description: z
    .string({ error: "DESCRIPTION_REQUIRED" })
    .trim()
    .min(1, "DESCRIPTION_REQUIRED")
    .max(4000, "DESCRIPTION_TOO_LONG"),
});

/** IT (ADMIN) triage update. */
export const bugUpdateSchema = z
  .object({
    status: statusSchema,
    priority: prioritySchema,
    owner: z.preprocess(
      (v) => {
        if (v === undefined || v === null) return null;
        if (typeof v === "string") {
          const t = v.trim();
          return t === "" ? null : t;
        }
        return v;
      },
      z.union([
        z.null(),
        z.enum(TICKET_OWNERS, { error: "OWNER_INVALID" }),
      ]),
    ),
    resolution: z
      .string()
      .trim()
      .max(4000, "RESOLUTION_TOO_LONG")
      .default(""),
  })
  .refine((v) => !STATUSES_NEED_NOTE.includes(v.status) || v.resolution !== "", {
    message: "RESOLUTION_REQUIRED",
    path: ["resolution"],
  });

export const featureSchema = z.object({
  title: z
    .string({ error: "TITLE_REQUIRED" })
    .trim()
    .min(1, "TITLE_REQUIRED")
    .max(160, "TITLE_TOO_LONG"),
  system: systemSchema,
  version: z.string().trim().max(32, "VERSION_TOO_LONG").default(""),
  effectiveDate: isoDateSchema,
  description: z
    .string({ error: "DESCRIPTION_REQUIRED" })
    .trim()
    .min(1, "DESCRIPTION_REQUIRED")
    .max(4000, "DESCRIPTION_TOO_LONG"),
  guide: z.string().trim().max(4000, "DESCRIPTION_TOO_LONG").default(""),
  url: z
    .string()
    .trim()
    .max(500, "URL_TOO_LONG")
    .default("")
    .refine((v) => v === "" || isHttpsUrl(v), "URL_INVALID"),
});

export const featureReadSchema = z.object({ read: z.boolean() });

/** Read-all must carry no payload; unknown keys are rejected. */
export const featureReadAllSchema = z.strictObject({});

/** Visiting /tickets marks bug sidebar badges seen — empty body only. */
export const bugsSeenSchema = z.strictObject({});

const emptyToUndefined = (v: unknown) =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const ticketListQuerySchema = z.object({
  month: z.preprocess(emptyToUndefined, monthSchema.optional()),
  team: z.preprocess(emptyToUndefined, teamSchema.optional()),
  status: z.preprocess(emptyToUndefined, statusSchema.optional()),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(100, "INVALID_INPUT").optional(),
  ),
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(1000).default(1),
  ),
});

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** First error code per top-level field: `{ title: "TITLE_REQUIRED" }`. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "_");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
