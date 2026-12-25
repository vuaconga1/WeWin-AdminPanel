import { z } from "zod";
import {
  emailSchema,
  firstZodCode,
  strongPasswordSchema,
  usernameSchema,
} from "@/lib/auth-credentials";
import {
  HR_POSITION_OPTIONS,
  HR_TEAM_OPTIONS,
  normalizeHrPosition,
  normalizeHrTeams,
} from "@/lib/workspace/constants";

const adminHrTeamsSchema = z
  .array(z.enum(HR_TEAM_OPTIONS))
  .max(HR_TEAM_OPTIONS.length)
  .transform((values) => normalizeHrTeams(values));

const adminPositionSchema = z
  .string()
  .trim()
  .max(160)
  .transform((value) => normalizeHrPosition(value))
  .pipe(z.union([z.literal(""), z.enum(HR_POSITION_OPTIONS)]));

export const adminRoleSchema = z.enum([
  "ADMIN",
  "OFFICE",
  "ACA",
  "MARKETING",
  "ACCOUNTANT",
  "LEADER",
  "TEACHER",
  "TA",
]);

export const adminCampusSchema = z.enum(["NTL", "XVNT"]);

export const listAdminUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  role: z
    .enum([
      "ADMIN",
      "OFFICE",
      "ACA",
      "MARKETING",
      "ACCOUNTANT",
      "LEADER",
      "TEACHER",
      "TA",
      "ALL",
    ])
    .default("ALL"),
  q: z.string().trim().max(128).optional(),
});

export const createAdminUserSchema = z.object({
  email: emailSchema,
  username: usernameSchema,
  fullName: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  role: adminRoleSchema.default("OFFICE"),
  campus: adminCampusSchema,
  position: adminPositionSchema.default(""),
  hrTeams: adminHrTeamsSchema.default([]),
  active: z.boolean().default(true),
  password: strongPasswordSchema,
});

export const updateAdminUserSchema = z
  .object({
    email: emailSchema.optional(),
    username: usernameSchema.optional(),
    fullName: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .transform((v) => {
        if (v === undefined) return undefined;
        if (v === null) return null;
        return v.length > 0 ? v : null;
      }),
    role: adminRoleSchema.optional(),
    campus: adminCampusSchema.nullable().optional(),
    position: adminPositionSchema.optional(),
    hrTeams: adminHrTeamsSchema.optional(),
    active: z.boolean().optional(),
    password: strongPasswordSchema.optional(),
  })
  .refine(
    (body) =>
      body.email !== undefined ||
      body.username !== undefined ||
      body.fullName !== undefined ||
      body.role !== undefined ||
      body.campus !== undefined ||
      body.position !== undefined ||
      body.hrTeams !== undefined ||
      body.active !== undefined ||
      body.password !== undefined,
    { message: "EMPTY_UPDATE" },
  );

export const changeOwnPasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: strongPasswordSchema,
  })
  .refine((body) => body.currentPassword !== body.newPassword, {
    message: "SAME_PASSWORD",
    path: ["newPassword"],
  });

export type CreateAdminUserInput = z.infer<typeof createAdminUserSchema>;
export type UpdateAdminUserInput = z.infer<typeof updateAdminUserSchema>;
export type ListAdminUsersQuery = z.infer<typeof listAdminUsersQuerySchema>;
export type ChangeOwnPasswordInput = z.infer<typeof changeOwnPasswordSchema>;

export { firstZodCode };

export const AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/** Profile avatars stay small — enough for a sidebar circle. */
export const MAX_AVATAR_BYTES = 1 * 1024 * 1024;

const CODE_MESSAGE: Record<string, string> = {
  INVALID_EMAIL: "Email không hợp lệ.",
  EMAIL_TYPO_GMAIL: "Email có vẻ gõ sai (gợi ý: gmail.com).",
  INVALID_USERNAME:
    "Username 2–64 ký tự, chỉ chữ/số và . _ -",
  WEAK_PASSWORD: "Mật khẩu không hợp lệ (tối đa 128 ký tự).",
  EMPTY_UPDATE: "Không có thay đổi để lưu.",
  INVALID_INPUT: "Dữ liệu không hợp lệ.",
  INVALID_CAMPUS: "Cơ sở phải là NTL hoặc XVNT.",
  SAME_PASSWORD: "Mật khẩu mới phải khác mật khẩu hiện tại.",
  BAD_CURRENT_PASSWORD: "Mật khẩu hiện tại không đúng.",
  AVATAR_REQUIRED: "Vui lòng chọn ảnh đại diện.",
  AVATAR_TOO_LARGE: "Ảnh đại diện tối đa 1MB.",
  AVATAR_TYPE_INVALID: "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
};

export function messageForCode(code: string): string {
  return CODE_MESSAGE[code] || "Dữ liệu không hợp lệ.";
}
