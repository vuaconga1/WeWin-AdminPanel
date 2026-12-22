import { prisma } from "@/lib/db";
import { readLabel } from "./reads";
import { archiveDays, dateKey, liveDays, meaningful, meeting, minuteVN } from "@/lib/class-sessions";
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
        lastReadAt: true,
        readIssue: true,
        openedAt: true,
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
        updatedAt: c.dataAt ?? c.lastReadAt,
        issue: c.issue ? "Lớp cần Học vụ kiểm tra." : null,
        readProblem: !!c.readIssue,
        ...meeting(info.schedule, dayVN(), minuteVN()),
      },
    ];
  });
  const unit = "D:" + dayVN(),
    ids = rows.map((r) => r.id);
  const reading = new Set(
    (
      await prisma.classSyncJob.findMany({
        where: { classId: { in: ids }, state: "RUNNING", kind: "READ" },
        select: { classId: true },
      })
    ).map((x) => x.classId),
  );
  const byClass = new Map(all.map((c) => [c.id, c]));
  // Never send roster details or board contents on a list request.
  const progress = ids.length
    ? await prisma.$queryRaw<
        {
          id: string;
          locked: boolean | null;
          members: string[];
          attended: string[];
          lesson: string[];
          excluded: number;
          recent: string[];
        }[]
      >`
   SELECT a.id, s.locked, a.snapshot->'members' AS members,
     jsonb_array_length(a.snapshot->'excluded') AS excluded,
     ARRAY(SELECT DISTINCT split_part(k,':',2) FROM jsonb_each_text(a.snapshot->'values') AS d(k,v)
       WHERE k LIKE 'D:%' AND btrim(v) <> '' AND btrim(v) !~ '^(#(REF!|N/A|VALUE!|ERROR!|DIV/0!|NUM!|NAME[?]|NULL!|SPILL!|CALC!)|[-–—]+)$'
       AND (split_part(k,':',3) IN ('lesson','daily') OR
         (split_part(k,':',3)='att' AND a.snapshot->'attendance' ? v))) AS recent,
     ARRAY(SELECT code FROM jsonb_array_elements_text(a.snapshot->'members') AS m(code)
       WHERE a.snapshot->'attendance' ? (a.snapshot->'values'->>(${unit + ":att:"} || code))) AS attended,
     ARRAY(SELECT coalesce(a.snapshot->'values'->>(${unit + ":lesson:"} || i::text), '')
       FROM generate_series(0, ${lessonFields.length - 1}::int) AS i) AS lesson
   FROM "ClassAssignment" a LEFT JOIN "ClassSession" s ON s."classId"=a.id AND s.unit=${unit}
   WHERE a.id IN (${Prisma.join(ids)}) AND a.snapshot IS NOT NULL AND COALESCE(a."dataAt",a."lastReadAt") IS NOT NULL`
    : [];
  const byId = new Map(progress.map((p) => [p.id, p]));
  return {
    admin: user.role === "ADMIN",
    readOnly: !classWebAllowsMode("WRITE"),
    validUntil: rows.length
      ? Math.min(...rows.map((r) => byClass.get(r.id)!.observedAt.getTime() + 900000))
      : null,
    manager: manages(user.role),
    rows: rows.map((r) => {
      const session = byId.get(r.id);
      const roster = new Set(masters.get(r.id)!.roster.map((s) => nameKey(s.code)));
      const members = session?.members.filter((code) => roster.has(code));
      const attended = new Set(session?.attended);
      const lastDay =
        session?.recent
          .filter((d) => dateKey(d) && d <= dayVN())
          .sort()
          .at(-1) ?? null;
      const readState = readLabel(byClass.get(r.id)!, reading.has(r.id));
      return {
        ...r,
        lastDay,
        readState,
        needsCheck: !!(
          r.issue ||
          r.readProblem ||
          !r.size ||
          session?.excluded ||
          (session && members?.length !== roster.size)
        ),
        locked: session?.locked ?? false,
        started: session?.locked != null,
        pendingAttendance: members?.filter((code) => !attended.has(code)).length ?? null,
        hasLesson: session?.lesson.some(meaningful) ?? null,
      };
    }),
  };
}
export async function detail(user: Actor, id: string) {
  const { c, master, roster, snapshot, current } = await access(prisma, id, user);
  const mode = effectiveClassWebMode(c.mode);
  const readOnly = mode === "READ_ONLY";
  const [sessions, pending, jobs] = await Promise.all([
    readOnly
      ? []
      : prisma.classSession.findMany({
          where: { classId: id },
          select: { unit: true, locked: true, edition: true },
        }),
    readOnly ? ({} as Awaited<ReturnType<typeof patches>>) : patches(prisma, id),
    prisma.classSyncJob.findMany({
      where: { classId: id, state: { in: readOnly ? ["RUNNING"] : ["PENDING", "RUNNING", "REVIEW"] } },
      orderBy: { updatedAt: "desc" },
      select: { state: true, kind: true },
      take: 15,
    }),
    !c.openedAt || Date.now() - c.openedAt.getTime() > 30000
      ? prisma.classAssignment.update({
          where: { id },
          data: { openedAt: new Date() },
          select: { id: true },
        })
      : null,
  ]);
  const cached = mode === "READ_ONLY" && c.lastReadAt && c.readIssue;
  const board = (c.dataAt || cached) && snapshot ? visibleBoard(snapshot, roster) : null;
  const readState = readLabel(
    { ...c, openedAt: new Date() },
    jobs.some((j) => j.kind === "READ" && j.state === "RUNNING"),
  );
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
    roster:
      !manages(user.role) ? roster.filter((r) => board?.members.includes(r.code)) : roster,
    size: roster.length,
    manager: manages(user.role),
    canPublish: mode === "SEND" && canChangeClass(current, "create"),
    canEdit: mode !== "READ_ONLY" && canChangeClass(current, "update"),
    canDiscard: mode !== "READ_ONLY" && canChangeClass(current, "delete"),
    board: board && !manages(user.role) ? { ...board, excluded: [] } : board,
    verified: board?.members.length ?? null,
    excluded: board
      ? new Set([
          ...board.excluded,
          ...roster.filter((r) => !board.members.includes(r.code)).map((r) => r.code),
        ]).size
      : null,
    days: board ? Object.keys(liveDays(board, roster)).sort() : [],
    readState,
    retryAt: c.retryReadAt,
    readProblem: !!c.readIssue,
    accessUntil: new Date(c.observedAt.getTime() + 900000),
    drafts: mode === "READ_ONLY" ? [] : drafts,
    sessions,
    jobs: readOnly ? [] : jobs,
    mode,
    issue:
      mode === "READ_ONLY"
        ? c.issue
          ? "Học vụ cần kiểm tra dữ liệu lớp."
          : null
        : drafts.length < Object.keys(pending).length
          ? "Nháp cũ khác kỳ hoặc học viên đã chuyển. Nhờ Academic đối soát."
          : c.issue,
    updatedAt: c.dataAt ?? (cached ? c.lastReadAt : null),
  };
}
export async function calendar(user: Actor, id: string, p: URLSearchParams) {
  const { c } = await access(prisma, id, user);
  const day = p.get("day");
  requireThat(
    day === null || (day && dateKey(day) === day && day <= dayVN()),
    "Ngày không hợp lệ.",
    400,
  );
  const blocks = await prisma.weWinAcademicSnapshot.findMany({
    where: {
      branch: c.branch,
      profileId: c.profileId,
      section: { in: ["attendance", "daily", "lessons"] },
      period: day ? { in: [day.slice(0, 7), "legacy"] } : { notIn: ["live", ""] },
    },
    select: { section: true, payload: true, status: true, period: true },
    orderBy: { period: "desc" },
  });
  const dates = archiveDays(blocks.filter((b) => b.status === "ok"));
  return {
    dates: Object.keys(dates).sort(),
    partial: blocks.some((b) => b.status !== "ok"),
    session: day ? (dates[day] ?? null) : null,
  };
}
export async function history(user: Actor, id: string, p: URLSearchParams) {
  const { c } = await access(prisma, id, user);
  if (p.get("section") === "feedback") {
    const list = await prisma.classPublication.findMany({
      where: { classId: id, unit: { startsWith: "T:" } },
      select: { id: true, createdAt: true, edition: true },
      orderBy: { createdAt: "desc" },
    });
    const selected =
      !p.get("period") || p.get("period") === "legacy"
        ? list[0]
        : list.find((x) => x.id === p.get("period"));
    const saved = selected
      ? await prisma.classPublication.findFirst({
          where: { classId: id, id: selected.id },
          select: { snapshot: true },
        })
      : null;
    const snap = saved?.snapshot as unknown as {
      roster: { name: string; code: string }[];
      values: Record<string, string>;
      test?: { label: string };
    };
    const payload = snap
      ? [
          {
            title: snap.test?.label || "Nhận xét đã lưu",
            columns: ["Mã học viên", "Họ tên", "Hướng cải thiện", "Nhận xét tổng quan"],
            rows: snap.roster.map((s) => [
              s.code,
              s.name,
              snap.values["F:H:" + s.code] || "",
              snap.values["F:I:" + s.code] || "",
            ]),
          },
        ]
      : [];
    return {
      periods: list.map((r) => r.id),
      labels: list.map(
        (r) =>
          r.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) +
          (r.edition ? " · Đính chính" : ""),
      ),
      data: selected ? { status: "ok", payload, dataAt: selected.createdAt } : null,
    };
  }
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
  requireThat(
    classWebAllowsMode(action === "preview" || action === "publish" ? "SEND" : "WRITE"),
    "Class Web đang bị giới hạn chế độ trên máy chủ.",
    403,
  );
  const input = request.parse(data),
    { unit } = input;
  requireThat(/^(NTL|XVNT)-WW\d+$/.test(id), "Không tìm thấy lớp.", 404);
  return prisma.$transaction(async (tx) => {
    await lock(tx, id.split("-")[0]);
    const permission =
      action === "discard"
        ? "delete"
        : action === "preview" || action === "publish"
          ? "create"
          : "update";
    const { c, roster, snapshot } = await access(tx, id, user, permission);
    const mode = effectiveClassWebMode(c.mode);
    requireThat(mode !== "READ_ONLY", "Lớp đang ở chế độ chỉ xem.", 403);
    if (action === "preview" || action === "publish")
      requireThat(mode === "SEND", "Cơ sở chưa bật gửi từ web.", 403);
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
      await tx.classSyncJob.updateMany({
        where: { classId: id, kind: "WRITE", state: "REVIEW" },
        data: { state: "DONE", lease: null },
      });
      const publishReview = await tx.classSyncJob.findFirst({
        where: { classId: id, kind: { in: ["PUBLISH", "VERIFY"] }, state: "REVIEW" },
        select: { id: true },
      });
      if (!publishReview) {
        await tx.classAssignment.update({ where: { id }, data: { issue: null } });
      }
      return { ok: true };
    }
    if (action === "unlock") {
      requireThat(manager && input.reason, "Chỉ Admin/ACA được mở khóa và phải ghi lý do.", 403);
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
    const override = manager && !!session.reason;
    if (action === "draft") {
      requireThat(board.members.length, "Chưa xác minh được học viên. Vui lòng liên hệ Học vụ.");
      requireThat(
        Object.values(pending).every((p) => p.cycle === board.cycle),
        "Nháp cũ đã khác kỳ. Liên hệ Academic.",
      );
      requireThat(input.changes?.length, "Không có thay đổi.", 400);
      requireThat(
        !running || (running.kind === "WRITE" && running.state === "PENDING"),
        "Đang ghi vào Sheet. Nháp của bạn vẫn được giữ và sẽ tự thử lưu lại.",
        409,
        running?.kind === "WRITE" && running.state === "RUNNING",
      );
      if (unit.startsWith("D:")) {
        const day = unit.slice(2);
        const hasLiveDay = Object.keys(board.values).some((k) => k.startsWith(unit + ":"));
        if (!hasLiveDay) {
          const sameMonth = day.slice(0, 7) === dayVN().slice(0, 7);
          let archivedDay = false;
          if (sameMonth) {
            const archivedBlocks = await tx.weWinAcademicSnapshot.findMany({
              where: {
                branch: c.branch,
                profileId: c.profileId,
                section: { in: ["attendance", "daily", "lessons"] },
                period: { in: [day.slice(0, 7), "legacy"] },
                status: "ok",
              },
              select: { section: true, payload: true },
            });
            archivedDay = Boolean(archiveDays(archivedBlocks)[day]);
          }
          requireThat(
            sameMonth && !archivedDay,
            "Buổi học này đã lưu trữ hoặc thuộc tháng trước. Vui lòng kiểm tra trên Google Sheets hoặc liên hệ Học vụ.",
          );
        }
      }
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
        if (running)
          await tx.classSyncJob.update({ where: { id: running.id }, data: { state: "DONE" } });
        await tx.classSyncJob.updateMany({
          where: { classId: id, kind: "WRITE", state: "REVIEW" },
          data: { state: "DONE", lease: null },
        });
        const publishReview = await tx.classSyncJob.findFirst({
          where: { classId: id, kind: { in: ["PUBLISH", "VERIFY"] }, state: "REVIEW" },
          select: { id: true },
        });
        if (!publishReview) {
          await tx.classAssignment.update({ where: { id }, data: { issue: null } });
        }
      } else if (
        !running &&
        Object.entries(pending).every(([k, p]) => p.base === (board.values[k] || ""))
      ) {
        await tx.classSyncJob.updateMany({
          where: { classId: id, kind: "WRITE", state: "REVIEW" },
          data: { state: "DONE", lease: null },
        });
        const publishReview = await tx.classSyncJob.findFirst({
          where: { classId: id, kind: { in: ["PUBLISH", "VERIFY"] }, state: "REVIEW" },
          select: { id: true },
        });
        if (!publishReview) {
          await tx.classAssignment.update({ where: { id }, data: { issue: null } });
        }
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
    const previous =
      session.edition && unit.startsWith("D:")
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
function enqueue(
  tx: Db,
  c: { id: string; branch: string },
  user: Actor,
  kind: string,
  payload: unknown,
) {
  return tx.classSyncJob.create({
    data: { branch: c.branch, classId: c.id, actor: user.id, kind, payload: asJson(payload) },
  });
}
