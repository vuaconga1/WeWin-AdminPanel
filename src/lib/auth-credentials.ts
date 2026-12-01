import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .email({ message: "INVALID_EMAIL" })
  .transform((email) => email.toLowerCase())
  .superRefine((email, ctx) => {
    if (email.endsWith("@gmai.com") || email.endsWith("@gnail.com")) {
      ctx.addIssue({ code: "custom", message: "EMAIL_TYPO_GMAIL" });
    }
  });

export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-zA-Z0-9._-]+$/, { message: "INVALID_USERNAME" });

/** Create / reset password: 8–128 chars, ≥1 letter and ≥1 digit. */
export const strongPasswordSchema = z
  .string()
  .min(8, { message: "WEAK_PASSWORD" })
  .max(128, { message: "WEAK_PASSWORD" })
  .superRefine((value, ctx) => {
    if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
      ctx.addIssue({ code: "custom", message: "WEAK_PASSWORD" });
    }
  });

/** Shared login identifier: email or username. */
export const loginIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .superRefine((value, ctx) => {
    if (value.includes("@")) {
      const r = emailSchema.safeParse(value);
      if (!r.success) {
        ctx.addIssue({
          code: "custom",
          message: r.error.issues[0]?.message || "INVALID_EMAIL",
        });
      }
      return;
    }
    const r = usernameSchema.safeParse(value);
    if (!r.success) {
      ctx.addIssue({
        code: "custom",
        message: r.error.issues[0]?.message || "INVALID_USERNAME",
      });
    }
  })
  .transform((value) => (value.includes("@") ? value.toLowerCase() : value));

export const loginPasswordSchema = z.string().min(1).max(128);

export const loginBodySchema = z.object({
  email: loginIdentifierSchema,
  password: loginPasswordSchema,
});

export type LoginBody = z.infer<typeof loginBodySchema>;

export function firstZodCode(error: z.ZodError): string {
  for (const issue of error.issues) {
    if (issue.message && /^[A-Z0-9_]+$/.test(issue.message)) return issue.message;
  }
  return "INVALID_INPUT";
}
