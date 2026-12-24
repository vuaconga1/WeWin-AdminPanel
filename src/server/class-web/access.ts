import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  grantsFor,
  manages,
  nameKey,
  type Staff,
  type Grants,
  type Board,
  type Roster,
  type Patches,
} from "@/lib/class-web";
import { requirePanelApi } from "@/lib/api-auth";
import { effectiveAccess, effectivePages, canWrite, type WriteAction } from "@/lib/page-access";
import type { Classroom } from "@/server/academic/contract";

export type Db = Prisma.TransactionClient;
export type Actor = { id: string; role: string; fullName: string | null };
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly retryable = false,
  ) {
    super(message);
  }
}
export function requireThat(
  condition: unknown,
  message: string,
  status = 409,
  retryable = false,
): asserts condition {
  if (!condition) throw new Problem(message, status, retryable);
}
export function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}
export async function respond(work: () => Promise<unknown>) {
  try {
    return reply(await work());
  } catch (e) {
    if (e instanceof Problem)
      return reply(e.retryable ? { error: e.message, retryable: true } : { error: e.message }, e.status);
    if (e instanceof ZodError || e instanceof SyntaxError)
      return reply({ error: "Dữ liệu không hợp lệ." }, 400);
    if (e instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(e.code))
      return reply({ error: "Dữ liệu vừa thay đổi. Hãy tải lại." }, 409);
    return reply({ error: "Chưa thể xử lý. Vui lòng thử lại." }, 503);
  }
}
export async function actor(req: Request) {
  if (req.method !== "GET") {
    const origin = req.headers.get("origin");
    const configuredOrigin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "");
    requireThat(
      req.headers.get("content-type")?.startsWith("application/json") &&
        (!origin ||
          origin === new URL(req.url).origin ||
          (!!configuredOrigin && origin === configuredOrigin)),
      "Yêu cầu không hợp lệ.",
      403,
    );
  }
  const auth = await requirePanelApi({ allowTeaching: true, page: "my-classes" });
  if (!auth.ok) throw new Problem("Cần đăng nhập.", auth.status);
  const user = await userById(prisma, auth.user.id);
  requireThat(
    user && effectivePages(user).includes("my-classes") && user.role === auth.user.role,
    "Không có quyền truy cập.",
    403,
  );
  return user;
}
export const userById = (tx: Db, id: string) =>
  tx.adminUser.findUnique({ where: { id }, select: { id: true, role: true, fullName: true, hiddenPages: true, grantedPages: true } });
export const people = (tx: Db) =>
  tx.adminUser.findMany({
    where: { role: { in: ["TEACHER", "TA"] } },
    select: { id: true, fullName: true, username: true },
  });
export async function currentUser(tx: Db, user: Actor) {
  const current = await userById(tx, user.id);
  requireThat(
    current && effectivePages(current).includes("my-classes") && current.role === user.role && current.fullName === user.fullName,
    "Tài khoản đã thay đổi. Hãy tải lại.",
    403,
  );
  return current;
}
// Account edits and duplicate names can invalidate grants between directory syncs.
export async function resolveGrants(tx: Db) {
  const [accounts, links] = await Promise.all([
    people(tx),
    tx.teachingIdentity.findMany({ select: { scope: true, name: true, userId: true } }),
  ]);
  return (c: { staff: unknown; id: string }) => grantsFor(c.staff as Staff, c.id, accounts, links);
}
export const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const asJson = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v));
export async function lock(tx: Db, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"class-web:" + id}))`;
}
export function audit(tx: Db, classId: string, who: string, action: string, detail: unknown) {
  return tx.classAuditLog.create({ data: { classId, actor: who, action, detail: asJson(detail) } });
}
export async function directory(tx: Db, branch?: string) {
  const rows = await tx.weWinAcademicSnapshot.findMany({
    where: { branch, profileId: "", period: "", section: "directory", status: "ok" },
    select: { branch: true, payload: true },
  });
  return new Map(
    rows.flatMap((d) =>
      (d.payload as unknown as Classroom[])
        .filter((c) => c.availability === "active")
        .map((c) => [d.branch + "-" + c.code, c] as const),
    ),
  );
}
export function canOpen(
  c: { active: boolean; observedAt: Date; staff: unknown; grants: unknown },
  user: Actor & { hiddenPages?: string[]; grantedPages?: string[] },
) {
  if (!effectivePages(user).includes("my-classes")) return false;
  if (!c.active || Date.now() - c.observedAt.getTime() > 15 * 60000) return false;
  if (manages(user.role)) return true;
  const roles = (c.grants as Grants)[user.id];
  return (
    !!roles?.length &&
    (c.staff as Staff).some(
      (s) => roles.includes(s.role) && nameKey(s.name) === nameKey(user.fullName || ""),
    )
  );
}
export function canChangeClass(user: Actor & { hiddenPages?: string[]; grantedPages?: string[] }, action: WriteAction) {
  return canWrite(effectiveAccess(user), "my-classes", action);
}

export async function access(tx: Db, id: string, user: Actor, action?: WriteAction) {
  const [row, grants, current] = await Promise.all([
    tx.classAssignment.findUnique({ where: { id } }),
    resolveGrants(tx),
    currentUser(tx, user),
  ]);
  if (action) requireThat(canChangeClass(current, action), "Không có quyền thao tác trên lớp.", 403);
  const c = row && { ...row, grants: grants(row) };
  requireThat(c && canOpen(c, current), "Lớp không khả dụng hoặc phân công đã thay đổi.", 403);
  const master = (await directory(tx, c.branch)).get(id);
  requireThat(master && master.profileId === c.profileId, "Hồ sơ lớp đã thay đổi. Chờ đồng bộ.");
  const roster = master.roster.map((s) => ({ ...s, code: nameKey(s.code) }));
  requireThat(
    new Set(roster.map((s) => s.code)).size === roster.length,
    "Trùng mã học viên trong danh sách lớp.",
  );
  const snapshot = c.snapshot as unknown as Board | null;
  return { c, master, roster, snapshot, current };
}
export function visibleBoard(board: Board, roster: Roster) {
  const enrolled = new Set(roster.map((r) => r.code));
  const members = board.members.filter((code) => enrolled.has(code));
  const values = Object.fromEntries(
    Object.entries(board.values).filter(
      ([k]) => k.includes(":lesson:") || members.includes(k.split(":").at(-1)!),
    ),
  );
  return {
    ...board,
    members,
    values,
    excluded: [...new Set([...board.excluded, ...board.members.filter((x) => !enrolled.has(x))])],
  };
}
export async function patches(tx: Db, classId: string) {
  const row = await tx.classDraft.findUnique({ where: { classId } });
  return (row?.patches ?? {}) as unknown as Patches;
}

export function jobIssue(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const issue = (payload as { issue?: unknown }).issue;
  return typeof issue === "string" && issue.trim() ? issue.trim() : null;
}
export function withJobIssue(payload: unknown, issue: string | null): Prisma.InputJsonValue {
  const base =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? { ...(payload as Record<string, unknown>) }
      : {};
  if (issue) base.issue = issue;
  else delete base.issue;
  return asJson(base);
}
export async function syncClassIssue(tx: Db, classId: string) {
  const reviews = await tx.classSyncJob.findMany({
    where: { classId, state: "REVIEW", kind: { in: ["PUBLISH", "VERIFY", "WRITE"] } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, kind: true, payload: true },
  });
  const publishJob = reviews.find((j) => j.kind === "PUBLISH" || j.kind === "VERIFY");
  const writeJob = reviews.find((j) => j.kind === "WRITE");
  let publishMsg = publishJob ? jobIssue(publishJob.payload) : null;
  const writeMsg = writeJob ? jobIssue(writeJob.payload) : null;
  let next: string | null = null;
  if (publishJob) {
    if (!publishMsg) {
      const existing =
        (await tx.classAssignment.findUnique({ where: { id: classId }, select: { issue: true } }))
          ?.issue ?? null;
      publishMsg =
        existing?.split(" · Ghi nháp: ")[0].trim() || "Có lượt phát hành cần đối soát.";
      await tx.classSyncJob.update({
        where: { id: publishJob.id },
        data: { payload: withJobIssue(publishJob.payload, publishMsg) },
      });
    }
    next = writeMsg && writeMsg !== publishMsg ? `${publishMsg} · Ghi nháp: ${writeMsg}` : publishMsg;
  } else if (writeJob) {
    next = writeMsg || "Có nháp ghi cần đối soát.";
  }
  await tx.classAssignment.update({ where: { id: classId }, data: { issue: next } });
  return next;
}

// Caller holds the branch lock. Never resume mutations after an assignment gap.
export async function quarantine(tx: Db, classIds: string[]) {
  if (!classIds.length) return;
  const jobs = await tx.classSyncJob.findMany({
    where: {
      classId: { in: classIds },
      state: { in: ["RUNNING", "PENDING"] },
      kind: { in: ["WRITE", "PUBLISH"] },
    },
    select: { id: true, classId: true, payload: true },
  });
  if (!jobs.length) return;
  const message = "Tác vụ trước khi tạm dừng cần được đối soát.";
  for (const job of jobs) {
    await tx.classSyncJob.update({
      where: { id: job.id },
      data: { state: "REVIEW", lease: null, payload: withJobIssue(job.payload, message) },
    });
  }
  for (const classId of new Set(jobs.map((j) => j.classId))) {
    await syncClassIssue(tx, classId);
  }
}
