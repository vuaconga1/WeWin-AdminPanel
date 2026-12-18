import { prisma } from "@/lib/db";
import { classWebAllowsMode, effectiveClassWebMode } from "@/lib/class-web-mode";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  dayVN,
  fieldError,
  lessonFields,
  manages,
  nameKey,
  review,
  unitSchema,
  type Staff,
} from "@/lib/class-web";
import { periodSchema, sectionSchema } from "@/server/academic/contract";
import {
  access,
  asJson,
  audit,
  canOpen,
  canChangeClass,
  currentUser,
  digest,
  directory,
  lock,
  patches,
  requireThat,
  resolveGrants,
  visibleBoard,
  type Actor,
  type Db,
} from "./access";

export async function listClasses(user: Actor) {
  const [all, masters, resolve] = await Promise.all([
    prisma.classAssignment.findMany({
      where: { active: true, observedAt: { gte: new Date(Date.now() - 900000) } },
      select: {
        id: true,
        code: true,
        branch: true,
        profileId: true,
        staff: true,
        active: true,
        observedAt: true,
        dataAt: true,
        issue: true,
      },
    }),
    directory(prisma),
    resolveGrants(prisma),
    currentUser(prisma, user),
  ]);
  const rows = all.flatMap((c) => {
    const info = masters.get(c.id);
    const grants = resolve(c);
    if (!canOpen({ ...c, grants }, user) || !info || info.profileId !== c.profileId) return [];
    return [
      {
        id: c.id,
        code: c.code,
        branch: c.branch,
        name: info.name,
        schedule: info.schedule,
        staff: c.staff as Staff,
        roles: grants[user.id] || [],
        size: info.roster.length,
        updatedAt: c.dataAt,
        issue: c.issue,
      },
    ];
  });
  const unit = "D:" + dayVN(),
    ids = rows.map((r) => r.id);
  // Project only today's status, never the complete class boards on a list request.
  const progress = ids.length
    ? await prisma.$queryRaw<
        {
          id: string;
          locked: boolean | null;
          members: string[];
          attended: string[];
          hasLesson: boolean;
        }[]
      >`
   SELECT a.id, s.locked, a.snapshot->'members' AS members,
     ARRAY(SELECT code FROM jsonb_array_elements_text(a.snapshot->'members') AS m(code)
       WHERE a.snapshot->'attendance' ? (a.snapshot->'values'->>(${unit + ":att:"} || code))) AS attended,
     EXISTS(SELECT FROM generate_series(0, ${lessonFields.length - 1}::int) AS i
       WHERE btrim(a.snapshot->'values'->>(${unit + ":lesson:"} || i::text)) <> '') AS "hasLesson"
   FROM "ClassAssignment" a LEFT JOIN "ClassSession" s ON s."classId"=a.id AND s.unit=${unit}
   WHERE a.id IN (${Prisma.join(ids)}) AND a.snapshot IS NOT NULL AND a."dataAt" IS NOT NULL`
    : [];
  const byId = new Map(progress.map((p) => [p.id, p]));
  return {
    admin: user.role === "ADMIN",
    manager: manages(user.role),
    rows: rows.map((r) => {
      const session = byId.get(r.id);
      const roster = new Set(masters.get(r.id)!.roster.map((s) => nameKey(s.code)));
      const members = session?.members.filter((code) => roster.has(code));
      const attended = new Set(session?.attended);
      return {
        ...r,
        locked: session?.locked ?? false,
        started: session?.locked != null,
        pendingAttendance: members?.filter((code) => !attended.has(code)).length ?? null,
        hasLesson: session?.hasLesson ?? null,
      };
    }),
  };
}
export async function detail(user: Actor, id: string) {
  const { c, master, roster, snapshot, current } = await access(prisma, id, user);
  await prisma.classAssignment.update({ where: { id }, data: { openedAt: new Date() } });
  const [sessions, pending, jobs] = await Promise.all([
    prisma.classSession.findMany({
      where: { classId: id },
      select: { unit: true, locked: true, edition: true },
    }),
    patches(prisma, id),
    prisma.classSyncJob.findMany({
      where: { classId: id, state: { in: ["PENDING", "RUNNING", "REVIEW"] } },
      orderBy: { updatedAt: "desc" },
      select: { state: true, kind: true },
      take: 15,
    }),
  ]);
  const board = c.dataAt && snapshot ? visibleBoard(snapshot, roster) : null;
  const drafts = Object.entries(pending).flatMap(([key, p]) =>
    board &&
    p.cycle === board.cycle &&
    (key.includes(":lesson:") || board.members.includes(key.split(":").at(-1)!))
      ? [
          {
            key,
            value: p.value,
            conflict: p.base !== (board.values[key] || "") && p.value !== (board.values[key] || ""),
          },
        ]
      : [],
  );
  return {
    id,
    code: c.code,
    branch: c.branch,
    name: master.name,
    schedule: master.schedule,
    staff: c.staff as Staff,
    roles: c.grants[user.id] || [],
    roster,
    manager: manages(user.role),
    canPublish: classWebAllowsMode("SEND") && canChangeClass(current, "create"),
    canEdit: classWebAllowsMode("WRITE") && canChangeClass(current, "update"),
    canDiscard: classWebAllowsMode("WRITE") && canChangeClass(current, "delete"),
    board,
    drafts,
    sessions,
    jobs,
    mode: effectiveClassWebMode(c.mode),
    issue:
      drafts.length < Object.keys(pending).length
        ? "Nháp cũ khác kỳ hoặc học viên đã chuyển. Nhờ Academic đối soát."
        : c.issue,
    updatedAt: c.dataAt,
  };
}
export async function history(user: Actor, id: string, p: URLSearchParams) {
  const { c } = await access(prisma, id, user);
  const section = sectionSchema.exclude(["feedback"]).parse(p.get("section") || "attendance");

  const chosen = periodSchema.parse(p.get("period") || "legacy");
  requireThat(chosen !== "live", "Chỉ xem các kỳ đã lưu.", 400);
  const where = { profileId: c.profileId, branch: c.branch, section };
  const [periods, data] = await Promise.all([
    prisma.weWinAcademicSnapshot.findMany({
      where: { ...where, period: { not: "live" } },
      select: { period: true },
      orderBy: { period: "desc" },
    }),
    prisma.weWinAcademicSnapshot.findFirst({
      where: { ...where, period: chosen },
      select: { status: true, payload: true, dataAt: true },
    }),
  ]);
  return { periods: periods.map((p) => p.period), data };
}
export async function status(user: Actor, id: string, p: URLSearchParams) {
  await access(prisma, id, user);
  const pub = await prisma.classPublication.findMany({
    where: { classId: id },
    select: { id: true, unit: true, edition: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 30,
    ...(p.get("cursor") ? { cursor: { id: p.get("cursor")! }, skip: 1 } : {}),
  });
  const deliveries = await prisma.classDelivery.findMany({
    where: { publicationId: { in: pub.map((x) => x.id) } },
  });
  const item = p.get("publication");
  const record = item
    ? await prisma.classPublication.findFirst({
        where: { id: item, classId: id },
        select: { snapshot: true },
      })
    : null;
  return { pub, deliveries, record };
}

const request = z
  .object({
    unit: unitSchema,
    cycle: z.string().min(1),
    changes: z
      .array(
        z
          .object({
            key: z.string().max(200),
            base: z.string().max(8000),
            value: z.string().max(8000),
            resolve: z.boolean().optional(),
          })
          .strict(),
      )
      .max(500)
      .optional(),
    token: z.string().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export async function change(user: Actor, id: string, action: string, data: unknown) {
  requireThat(classWebAllowsMode(action === "preview" || action === "publish" ? "SEND" : "WRITE"),
    "Class Web đang bị giới hạn chế độ trên máy chủ.", 403);
  const input = request.parse(data),
    { unit } = input;
  requireThat(/^(NTL|XVNT)-WW\d+$/.test(id), "Không tìm thấy lớp.", 404);
  return prisma.$transaction(async (tx) => {
    await lock(tx, id.split("-")[0]);
    const permission = action === "discard" ? "delete" :
      action === "preview" || action === "publish" ? "create" : "update";
    const { c, roster, snapshot } = await access(tx, id, user, permission);
    const manager = manages(user.role);
    requireThat(snapshot && input.cycle === snapshot.cycle, "Kỳ học đã thay đổi. Hãy tải lại.");
    const board = visibleBoard(snapshot, roster);
    if (action !== "discard" && action !== "unlock")
      requireThat(c.dataAt && Date.now() - c.dataAt.getTime() < 300000, "Chờ Connector đọc lại lớp.");
    const session = await tx.classSession.upsert({
      where: { classId_unit: { classId: id, unit } },
      create: { classId: id, unit },
      update: {},
    });
    const pending = await patches(tx, id);
    const running = await tx.classSyncJob.findFirst({
      where: { classId: id, state: { in: ["RUNNING", "PENDING"] }, kind: { in: ["WRITE", "PUBLISH"] } },
      select: { kind: true, state: true, id: true },
    });
    if (action === "discard") {
      requireThat(
        manager && input.reason && !running,
        "Cần quyền quản lý, lý do và không có lượt ghi đang chạy.",
        403,
      );
      await audit(tx, id, user.id, "DISCARD", { reason: input.reason, pending });
      await tx.classDraft.deleteMany({ where: { classId: id } });
      return { ok: true };
    }
    if (action === "unlock") {
      requireThat(manager && input.reason, "Chỉ Admin/ACA được mở khóa và phải ghi lý do.", 403);
      requireThat(c.mode !== "READ_ONLY", "Lớp đang ở chế độ chỉ xem.", 403);
      requireThat(!running && !Object.keys(pending).length, "Đang xử lý lượt trước.");
      requireThat(
        session.locked || (!session.edition && unit.startsWith("D:") && unit.slice(2) < dayVN()),
        "Buổi hoặc bài chưa khóa và chưa quá hạn.",
      );
      const previous = await tx.classPublication.findUnique({
        where: { classId_unit_edition: { classId: id, unit, edition: session.edition } },
        select: { id: true },
      });
      if (previous) {
        const verifying = await tx.classSyncJob.findFirst({
          where: {
            classId: id,
            kind: "VERIFY",
            state: { in: ["RUNNING", "PENDING"] },
            payload: { path: ["publicationId"], equals: previous.id },
          },
          select: { id: true },
        });
        requireThat(!verifying, "Đang chờ biên nhận lượt gửi trước.");
      }
      await tx.classSession.update({
        where: { classId_unit: { classId: id, unit } },
        data: { locked: false, edition: { increment: 1 }, reason: input.reason },
      });
      await audit(tx, id, user.id, "UNLOCK", { unit, reason: input.reason });
      return { ok: true };
    }
    requireThat(!session.locked, "Buổi hoặc bài đã khóa.");
    requireThat(!session.edition || manager, "Chỉ quản lý được xử lý đính chính.", 403);
    requireThat(c.mode !== "READ_ONLY", "Lớp đang ở chế độ chỉ xem.", 403);
    const override = manager && !!session.reason;
    if (action === "draft") {
      requireThat(
        Object.values(pending).every((p) => p.cycle === board.cycle),
        "Nháp cũ đã khác kỳ. Liên hệ Academic.",
      );
      requireThat(input.changes?.length, "Không có thay đổi.", 400);
      requireThat(
        !running || (running.kind === "WRITE" && running.state === "PENDING"),
        "Đang ghi vào Sheet. Vui lòng thử lại.",
      );
      if (!running && Object.keys(pending).length)
        requireThat(
          input.changes.every(
            (f) => f.resolve && pending[f.key] && pending[f.key].base !== (board.values[f.key] || ""),
          ),
          "Nháp đã dừng. Cần đối soát trước khi ghi lại.",
        );
      for (const { key, base, value, resolve } of input.changes) {
        const error = fieldError(board, unit, key, value, override);
        requireThat(!error, error, 400);
        const original = board.values[key] || "",
          prior = pending[key];
        requireThat(
          (prior?.value ?? original) === base,
          "Ô đã được người khác sửa. Giữ nháp và tải lại để đối chiếu.",
        );
        if (prior && prior.base !== original)
          requireThat(resolve, "Có thay đổi từ Google Sheet. Cần xác nhận lại.");
        if (value === original) delete pending[key];
        else pending[key] = { base: original, value, actor: user.id, unit, cycle: board.cycle };
      }
      const stored = asJson(pending);
      await tx.classDraft.upsert({
        where: { classId: id },
        create: { classId: id, patches: stored },
        update: { patches: stored },
      });
      if (!Object.keys(pending).length) {
        if (running) await tx.classSyncJob.update({ where: { id: running.id }, data: { state: "DONE" } });
      } else if (
        !running &&
        Object.entries(pending).every(([k, p]) => p.base === (board.values[k] || ""))
      ) {
        await enqueue(tx, c, user, "WRITE", { cycle: board.cycle });
      }
      await audit(tx, id, user.id, "DRAFT", { unit, changes: input.changes });
      return { ok: true };
    }
    requireThat(action === "preview" || action === "publish", "Không có thao tác này.", 404);
    requireThat(!running && !Object.keys(pending).length && !c.issue, "Chờ đồng bộ xong trước khi gửi.");
    requireThat(
      c.dataAt && Date.now() - c.dataAt.getTime() < 180000,
      "Bản lớp đã cũ, cần chờ đọc lại Sheet.",
    );
    const summary = review(board, unit, roster, override);
    const selected = Object.fromEntries(
      Object.entries(board.values).filter(
        ([k]) =>
          (k.startsWith(unit + ":") || (unit.startsWith("T:") && k.startsWith("F:"))) &&
          (k.includes(":lesson:") || summary.included.includes(k.split(":").at(-1)!)),
      ),
    );
    const previous = session.edition && unit.startsWith("D:")
      ? await tx.classPublication.findUnique({
          where: { classId_unit_edition: { classId: id, unit, edition: session.edition - 1 } },
          select: { snapshot: true },
        })
      : null;
    const prior = previous?.snapshot as { values: Record<string, string> } | undefined;
    const clearedDaily: Record<string, string> = {};
    for (const code of summary.included) {
      const key = unit + ":daily:" + code;
      if (prior?.values[key] && !selected[key]) clearedDaily[code] = prior.values[key];
    }
    const frozen = {
      clearedDaily,
      unit,
      cycle: board.cycle,
      edition: session.edition,
      reason: session.reason,
      values: selected,
      summary,
      roster: roster.filter((r) => summary.included.includes(r.code)),
      test: board.tests.find((t) => "T:" + t.id === unit) ?? null,
    };
    const token = digest([id, user.id, c.profileId, c.staff, c.mode, frozen]);
    if (action === "preview") return { token, ...summary, values: selected };
    requireThat(c.mode === "SEND", "Chưa cho phép phát hành.", 403);
    requireThat(
      !summary.problems.length && input.token === token,
      "Nội dung hoặc người nhận đã thay đổi. Xem trước lại.",
    );
    const pub = await tx.classPublication.create({
      data: { classId: id, unit, edition: session.edition, actor: user.id, snapshot: asJson(frozen) },
    });
    await tx.classSession.update({
      where: { classId_unit: { classId: id, unit } },
      data: { locked: true },
    });
    await enqueue(tx, c, user, "PUBLISH", { publicationId: pub.id });
    await audit(tx, id, user.id, "PUBLISH", { unit, publicationId: pub.id });
    return { id: pub.id };
  });
}
function enqueue(tx: Db, c: { id: string; branch: string }, user: Actor, kind: string, payload: unknown) {
  return tx.classSyncJob.create({
    data: { branch: c.branch, classId: c.id, actor: user.id, kind, payload: asJson(payload) },
  });
}
