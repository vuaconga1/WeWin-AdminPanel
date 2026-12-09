import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const branches = ["NTL", "XVNT"] as const;
export const sections = ["attendance", "daily", "tests", "feedback", "lessons"] as const;
export const branchSchema = z.enum(branches);
export const profileSchema = z.string().regex(/^[\w-]{25,100}$/);
export const sectionSchema = z.enum(sections);
export const periodSchema = z.string().regex(/^(?:live|legacy|\d{4}-(?:0[1-9]|1[0-2]))$/);
const name = z.string().min(1).max(160);
const student = z.object({ code: z.string().min(1).max(50), name });
const classroom = z.object({
  profileId: profileSchema,
  code: z.string().regex(/^WW\d+$/),
  name, teacher: z.string().max(160), schedule: z.string().max(250),
  availability: z.enum(["active", "unverified"]),
  roster: z.array(student).max(1500),
});
export const tableSchema = z.object({
  title: name,
  columns: z.array(name).min(1).max(200),
  rows: z.array(z.array(z.string().max(8000)).max(200)).max(2500),
}).refine(t => t.rows.every(row => row.length === t.columns.length));
const details = z.object({
  profileId: profileSchema, section: sectionSchema, period: periodSchema,
  status: z.enum(["ok", "error"]), tables: z.array(tableSchema).max(120).optional(),
}).refine(r => r.status === "ok" ? r.tables !== undefined : r.tables === undefined);
export const packetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("directory"), observedAt: z.iso.datetime(), classes: z.array(classroom).max(600),
  }).refine(p => new Set(p.classes.map(c => c.profileId)).size === p.classes.length &&
                new Set(p.classes.map(c => c.code)).size === p.classes.length),
  z.object({ kind: z.literal("detail"), observedAt: z.iso.datetime(), records: z.array(details).min(1).max(24) }),
]);

export type Branch = typeof branches[number];
export type Classroom = z.infer<typeof classroom>;
export type Table = z.infer<typeof tableSchema>;
export type Packet = z.infer<typeof packetSchema>;

export function verifySignature(branch: Branch, stamp: string, signature: string, raw: Uint8Array, secret?: string, now = Date.now()) {
  if (!secret || secret.length < 32 || !/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  if (Math.abs(now - Number(stamp) * 1000) > 5 * 60_000) return false;
  const expected = createHmac("sha256", secret).update(branch + "\n" + stamp + "\n").update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function getHeadcounts(classes: Classroom[]) {
  const active = classes.filter(c => c.availability === "active");
  const students = new Set<string>();
  let enrollments = 0;
  for (const c of active) {
    const codes = new Set(c.roster.map(s => s.code.trim().toUpperCase()).filter(Boolean));
    enrollments += codes.size;
    codes.forEach(code => students.add(code));
  }
  return { classes: active.length, students: students.size, enrollments };
}
