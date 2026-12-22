import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { classWebAllowsMode } from "@/lib/class-web-mode";
import { pickRead, failedRead } from "./reads";
import {
  boardSchema,
  staffSchema,
  fieldError,
  manages,
  nameKey,
  type Board,
  type Roster,
} from "@/lib/class-web";
import {
  asJson,
  audit,
  canOpen,
  canChangeClass,
  directory,
  lock,
  patches,
  quarantine,
  requireThat,
  resolveGrants,
  userById,
  visibleBoard,
  type Db,
} from "./access";

const modes = z.enum(["READ_ONLY", "WRITE", "SEND"]);
// V2 sets invalidAssignment before opening Drive. Its generic exception can
// mean a transient outage; explicit validation failures require a new READ.
const v2OpenError = "Không xử lý được lớp. IT kiểm tra kết nối, mẫu và quyền.";
const item = z.object({
  code: z.string().regex(/^WW\d+$/),
  profileId: z.string().regex(/^[\w-]{25,100}$/),
  staff: staffSchema,
});
const requestedScope = z.array(item.shape.code).min(1).max(600).optional();
const delivery = z.object({
  recipient: z.string().max(110),
  channel: z.enum(["STUDENT", "PORTAL", "ATTENDANCE", "ZALO", "EMAIL", "AUDIT"]),
  state: z.enum(["DONE", "QUEUED", "SKIPPED", "FAILED", "UNKNOWN", "SENT"]),
  detail: z.string().max(240),
});
const report = z.object({
  scope: requestedScope,
  job: z.string(),
  lease: z.string(),
  board: boardSchema.optional(),
  error: z.string().max(300).optional(),
  deliveries: z.array(delivery).max(2500).optional(),
  more: z.boolean().optional(),
  invalidAssignment: z.boolean().optional(),
});
export function authenticate(req: Request, op: string, raw: string) {
  const read = (k: string) => req.headers.get("x-class-" + k) || "";
  const branch = z.enum(["NTL", "XVNT"]).parse(read("branch")),
    at = read("time"),
    nonce = read("nonce"),
    signature = read("signature");
  const key = process.env["CLASS_WEB_SECRET_" + branch];
  requireThat(
    key &&
      key.length >= 32 &&
      /^\d{10}$/.test(at) &&
      Math.abs(Date.now() - Number(at) * 1000) < 120000 &&
      /^[\w-]{20,80}$/.test(nonce) &&
      /^[a-f0-9]{64}$/.test(signature),
    "Unauthorized",
    401,
  );
  const expected = createHmac("sha256", key).update([branch, op, at, nonce, raw].join("\n")).digest();
  requireThat(timingSafeEqual(expected, Buffer.from(signature, "hex")), "Unauthorized", 401);
  return { branch, nonce };
}
async function sync(tx: Db, branch: string, data: unknown, previous: Date | null, pilot: boolean) {
  const v = z
    .object({
      at: z.number().int(),
      mode: modes,
      classes: z.array(item).max(600),
      scope: requestedScope,
      bootstrap: z.boolean().optional(),
    })
    .parse(data);
  requireThat(
    pilot === !!v.scope && (!v.bootstrap || (pilot && v.mode === "READ_ONLY")),
    "Invalid scope",
  );
  const scope = v.scope?.map((code) => branch + "-" + code);
  if (scope) {
    requireThat(
      new Set(scope).size === scope.length &&
        v.classes.every((row) => scope.includes(branch + "-" + row.code)) &&
        (!v.bootstrap ||
          (scope.length === v.classes.length && v.classes.every((row) => row.staff.length))),
      "Incomplete pilot",
    );
  }
  requireThat(
    Math.abs(Date.now() - v.at) < 300000 && v.at > (previous?.getTime() || 0),
    "Old assignment data",
  );
  const masters = await directory(tx, branch),
    resolve = await resolveGrants(tx);
  const ids = new Set<string>(),
    rejected = new Set<string>();
  const codes = new Map<string, number>(),
    files = new Map<string, number>();
  for (const row of v.classes) {
    codes.set(row.code, (codes.get(row.code) ?? 0) + 1);
    files.set(row.profileId, (files.get(row.profileId) ?? 0) + 1);
  }
  const observedAt = new Date(v.at);
  // Never silently replay writes queued before a pause or connector outage.
  const interrupted = !previous || v.at - previous.getTime() > 900000;
  const prior = await tx.classAssignment.findMany({
    where: { branch },
    select: {
      id: true,
      profileId: true,
      mode: true,
      active: true,
      readIssue: true,
      readFailures: true,
      staff: true,
      grants: true,
      observedAt: true,
    },
  });
  const changed = new Set<string>();
  const byId = new Map(prior.map((row) => [row.id, row]));
  const owners = new Map(prior.map((row) => [row.profileId, row.id]));
  let rechecks = 0;
  for (const row of v.classes) {
    const id = branch + "-" + row.code,
      master = masters.get(id);
    const old = byId.get(id);
    const owner = owners.get(row.profileId);
    if (
      codes.get(row.code) !== 1 ||
      files.get(row.profileId) !== 1 ||
      master?.profileId !== row.profileId ||
      (old && old.profileId !== row.profileId) ||
      (owner && owner !== id)
    ) {
      // Bootstrap is atomic. Regular runs isolate ambiguous files without remapping old history.
      requireThat(!v.bootstrap, "Unverified class or file: " + id);
      rejected.add(row.code);
      continue;
    }
    ids.add(id);
    const grants = asJson(resolve({ id, staff: row.staff }));
    if (old && (!isDeepStrictEqual(old.staff, row.staff) || !isDeepStrictEqual(old.grants, grants)))
      changed.add(id);
    // Signed bootstrap has already opened and read the file. Ordinary sync
    // verifies the folder but cannot certify a previously rejected workbook.
    const invalid = old?.readIssue === "INVALID" || old?.readIssue === "RECHECK";
    const recheck = invalid && !v.bootstrap;
    if (recheck) rechecks++;
    const fields = {
      branch,
      code: row.code,
      profileId: row.profileId,
      staff: row.staff,
      grants,
      active: !recheck,
      ...(invalid ? { readIssue: recheck ? "RECHECK" : "SOURCE" } : {}),
      observedAt,
      mode: v.mode,
    };
    await tx.classAssignment.upsert({ where: { id }, create: { id, ...fields }, update: fields });
  }
  // Never replace a whole directory with an entirely unverified non-empty batch.
  requireThat(pilot || !v.classes.length || ids.size > 0, "No verified classes in directory");
  await tx.classAssignment.updateMany({
    where: { branch, id: { ...(scope ? { in: scope } : {}), notIn: [...ids] } },
    data: { active: false },
  });
  const paused = prior
    .filter((r) => !scope || scope.includes(r.id))
    .filter(
      (r) =>
        interrupted ||
        r.observedAt.getTime() !== previous?.getTime() ||
        r.mode !== v.mode ||
        !ids.has(r.id) ||
        !r.active ||
        changed.has(r.id),
    )
    .map((r) => r.id);
  await quarantine(tx, paused);
  // Sync advances the branch generation. A read from a previous generation
  // can no longer finish. Do not release a write or delivery on this path.
  // A lost result can be superseded by sync before its seven-minute lease
  // expires. Charge both cases, but never change an out-of-pilot assignment.
  const interruptedReads = await tx.classSyncJob.findMany({
    where: { branch, kind: "READ", state: "RUNNING", classId: { in: [...ids] } },
    select: { classId: true },
  });
  for (const { classId } of interruptedReads) {
    const row = byId.get(classId)!;
    await tx.classAssignment.update({
      where: { id: classId },
      data: failedRead(
        row.readFailures,
        Date.now(),
        v.bootstrap ? "SOURCE" : (row.readIssue ?? "SOURCE"),
      ),
    });
  }
  await tx.classSyncJob.updateMany({
    where: { branch, kind: "READ", state: "RUNNING" },
    data: { state: "DONE", lease: null },
  });
  await tx.classWebRequest.update({ where: { branch }, data: { directoryAt: observedAt } });
  return { ok: true, active: ids.size - rechecks, rejected: [...rejected] };
}

async function claim(tx: Db, branch: string, data: unknown, directoryAt?: Date | null) {
  const { mode, scope } = z.object({ mode: modes, scope: requestedScope }).parse(data);
  const now = new Date();
  if (!directoryAt || now.getTime() - directoryAt.getTime() > 900000) return { job: null };
  // Only rows accepted by the latest locked sync carry its strictly increasing timestamp.
  // A missing or wider client scope can never expand this server-side set.
  const rows = await tx.classAssignment.findMany({
    where: {
      branch,
      OR: [{ active: true }, { readIssue: "RECHECK" }],
      observedAt: directoryAt,
      mode,
      ...(scope ? { code: { in: scope } } : {}),
    },
    select: {
      id: true,
      profileId: true,
      active: true,
      readIssue: true,
      openedAt: true,
      dataAt: true,
      retryReadAt: true,
      readFailures: true,
    },
  });
  if (!rows.length) return { job: null };
  const inScope = { in: rows.map((row) => row.id) };
  const busy = await tx.classSyncJob.findFirst({
    where: { branch, classId: inScope, state: "RUNNING", availableAt: { gt: now } },
    select: { id: true },
  });
  if (busy) return { job: null };
  const expired = await tx.classSyncJob.findMany({
    where: { branch, classId: inScope, state: "RUNNING", availableAt: { lte: now } },
  });
  for (const j of expired) {
    if (j.kind === "READ") {
      const row = rows.find((r) => r.id === j.classId)!;
      const failure = failedRead(row.readFailures, Date.now(), row.readIssue ?? "SOURCE");
      await tx.classAssignment.update({ where: { id: row.id }, data: failure });
      row.retryReadAt = failure.retryReadAt;
    }
    const uncertain = j.kind === "PUBLISH" || j.kind === "WRITE";
    await tx.classSyncJob.update({
      where: { id: j.id },
      data: { state: uncertain ? "REVIEW" : j.kind === "READ" ? "DONE" : "PENDING", lease: null },
    });
    if (uncertain)
      await tx.classAssignment.update({
        where: { id: j.classId },
        data: { issue: "Tác vụ mất phản hồi, cần đối soát trước khi thử lại.", dataAt: null },
      });
  }
  const kinds = mode === "SEND" ? ["PUBLISH", "WRITE", "VERIFY"] : mode === "WRITE" ? ["WRITE"] : [];
  let j = await tx.classSyncJob.findFirst({
    where: {
      branch,
      classId: { in: rows.filter((r) => r.active).map((r) => r.id) },
      state: "PENDING",
      availableAt: { lte: now },
      kind: { in: kinds },
    },
    orderBy: { createdAt: "asc" },
  });
  const masters = await directory(tx, branch);
  if (!j) {
    // V2 has no tick ID. Its 170s claim loop fits within this conservative rolling cap.
    const preload =
      process.env["CLASS_WEB_PRELOAD_" + branch] === "true" &&
      (await tx.classSyncJob.count({
        where: {
          branch,
          kind: "READ",
          actor: "preload",
          createdAt: { gte: new Date(now.getTime() - 180000) },
        },
      })) < 2;
    const eligible = rows.filter((row) => masters.get(row.id)?.profileId === row.profileId);
    const c = pickRead(eligible, (id) => masters.get(id)?.schedule, now, preload);
    if (!c) return { job: null };
    // An old open must not turn a failed speculative preload into demand.
    if (c.background)
      await tx.classAssignment.updateMany({
        where: { id: c.id, openedAt: { lt: new Date(now.getTime() - 240000) } },
        data: { openedAt: null },
      });
    j = await tx.classSyncJob.create({
      data: {
        classId: c.id,
        branch,
        actor: c.background ? "preload" : "connector",
        kind: "READ",
        payload: {},
      },
    });
  }
  const c = await tx.classAssignment.findUniqueOrThrow({ where: { id: j.classId } });
  const master = masters.get(c.id);
  const pending = j.kind === "WRITE" ? await patches(tx, c.id) : {};
  const actorIds = [
    ...new Set(
      j.kind === "WRITE"
        ? Object.values(pending).map((p) => p.actor)
        : j.kind === "READ" || j.kind === "VERIFY"
          ? []
          : [j.actor],
    ),
  ];
  const actors = [];
  const grants = actorIds.length ? (await resolveGrants(tx))(c) : {};
  const managers = new Set<string>();
  let valid =
    (c.active || (j.kind === "READ" && c.readIssue === "RECHECK")) &&
    master?.profileId === c.profileId &&
    Date.now() - c.observedAt.getTime() <= 900000 &&
    (j.kind === "READ" || c.mode === mode);
  for (const who of actorIds) {
    const person = await userById(tx, who);
    if (
      !person ||
      !canOpen({ ...c, grants }, person) ||
      !canChangeClass(person, j.kind === "WRITE" ? "update" : "create")
    ) {
      valid = false;
      break;
    }
    if (manages(person.role)) managers.add(who);
    actors.push({ name: person.fullName, manager: manages(person.role), roles: grants[who] || [] });
  }
  const roster = master?.roster.map((s) => ({ ...s, code: nameKey(s.code) })) ?? [];
  if (new Set(roster.map((s) => s.code)).size !== roster.length) valid = false;
  const payload = j.payload as { publicationId?: string; cycle?: string };
  const publication = payload.publicationId
    ? await tx.classPublication.findFirst({ where: { id: payload.publicationId, classId: c.id } })
    : null;
  if (j.kind === "PUBLISH" || j.kind === "VERIFY") {
    if (!publication) valid = false;
    else if (j.kind === "PUBLISH") {
      const { unit, edition, snapshot } = publication;
      const frozen = snapshot as unknown as { cycle: string; roster: Roster };
      const session = await tx.classSession.findUnique({
        where: { classId_unit: { classId: c.id, unit } },
      });
      const enrolled = new Map(roster.map((s) => [s.code, s.name]));
      valid =
        valid &&
        !!session?.locked &&
        session.edition === edition &&
        publication.actor === j.actor &&
        (!edition || managers.has(j.actor)) &&
        frozen.cycle === (c.snapshot as unknown as Board | null)?.cycle &&
        frozen.roster.every((s) => enrolled.get(s.code) === s.name);
    }
  } else if (j.kind === "WRITE") {
    const board = c.snapshot && visibleBoard(c.snapshot as unknown as Board, roster);
    const units = [...new Set(Object.values(pending).map((p) => p.unit))];
    const sessions = await tx.classSession.findMany({ where: { classId: c.id, unit: { in: units } } });
    valid =
      valid &&
      !!board &&
      !!c.dataAt &&
      board.cycle === payload.cycle &&
      units.length > 0 &&
      Object.entries(pending).every(([key, p]) => {
        const session = sessions.find((s) => s.unit === p.unit);
        const override = managers.has(p.actor) && !!session?.reason;
        return (
          session &&
          !session.locked &&
          (!session.edition || override) &&
          p.cycle === board.cycle &&
          (board.values[key] || "") === p.base &&
          !fieldError(board, p.unit, key, p.value, override)
        );
      });
  }
  if (!valid) {
    await tx.classSyncJob.update({ where: { id: j.id }, data: { state: "REVIEW" } });
    await tx.classAssignment.update({
      where: { id: c.id },
      data: { issue: "Phân công hoặc hồ sơ thay đổi. Kiểm tra lại." },
    });
    return { job: null };
  }
  const lease = directoryAt.getTime() + ":" + randomUUID();
  await tx.classSyncJob.update({
    where: { id: j.id },
    data: {
      state: "RUNNING",
      lease,
      attempts: { increment: 1 },
      availableAt: new Date(Date.now() + 420000),
    },
  });
  const deliveries = publication
    ? await tx.classDelivery.findMany({ where: { publicationId: publication.id } })
    : [];
  return {
    job: j.id,
    lease,
    kind: j.kind,
    code: c.code,
    profileId: c.profileId,
    staff: c.staff,
    actors,
    roster: master!.roster,
    patches: j.kind === "WRITE" ? pending : {},
    payload: j.payload,
    publication,
    deliveries,
  };
}

async function finish(tx: Db, branch: string, data: unknown, directoryAt?: Date | null) {
  const v = report.parse(data);
  const j = await tx.classSyncJob.findFirst({
    where: { id: v.job, branch, lease: v.lease, state: "RUNNING", availableAt: { gt: new Date() } },
  });
  requireThat(j, "Stale lease");
  requireThat(directoryAt && j.lease?.startsWith(directoryAt.getTime() + ":"), "Stale directory lease");
  requireThat(
    classWebAllowsMode(j.kind === "READ" ? "READ_ONLY" : j.kind === "WRITE" ? "WRITE" : "SEND"),
    "Class Web đang bị giới hạn chế độ trên máy chủ.",
    403,
  );
  const c = await tx.classAssignment.findUniqueOrThrow({ where: { id: j.classId } });
  requireThat(
    (c.active || (j.kind === "READ" && c.readIssue === "RECHECK")) &&
      c.branch === branch &&
      c.observedAt.getTime() === directoryAt.getTime() &&
      (!v.scope || v.scope.includes(c.code)),
    "Assignment outside connector scope",
  );
  const pub = (j.payload as { publicationId?: string }).publicationId;
  requireThat(!v.more || j.kind === "PUBLISH", "Unexpected continuation");
  requireThat(!v.board || j.kind !== "VERIFY", "Unexpected board");
  requireThat(pub || !v.deliveries?.length, "Unexpected deliveries");
  let issue = v.error || null;
  const updates: Prisma.ClassAssignmentUpdateInput = {};
  if (v.invalidAssignment) {
    requireThat(issue && !v.board && !v.deliveries, "Invalid assignment report");
    updates.active = false;
    const transient = j.kind === "READ" && issue === v2OpenError && c.readIssue !== "RECHECK";
    Object.assign(updates, failedRead(c.readFailures, Date.now(), transient ? "SOURCE" : "INVALID"));
    if (!transient) updates.lastReadAt = null;
  }
  if (v.board) {
    if (!issue) {
      if (!c.active) {
        const master = (await directory(tx, branch)).get(c.id);
        requireThat(master?.profileId === c.profileId, "Class no longer verified");
        updates.active = true;
      }
      updates.snapshot = asJson(v.board);
      updates.lastReadAt = updates.dataAt = new Date();
      updates.readIssue = updates.retryReadAt = null;
      updates.readFailures = 0;
    } else updates.dataAt = null;
    if (j.kind === "WRITE") {
      const pending = await patches(tx, c.id);
      for (const [k, p] of Object.entries(pending)) {
        if (p.cycle === v.board.cycle && (v.board.values[k] || "") === p.value) delete pending[k];
      }
      if (Object.keys(pending).length && !issue)
        issue = "Sheet có thay đổi. Đối chiếu các ô trước khi lưu.";
      await tx.classDraft.updateMany({ where: { classId: c.id }, data: { patches: asJson(pending) } });
    }
  } else if (!pub) {
    issue = issue || "Không đọc được dữ liệu lớp.";
    updates.dataAt = null;
    if (j.kind !== "READ" && !v.invalidAssignment) updates.openedAt = null;
  }
  if (pub) {
    const prior = await tx.classDelivery.findMany({
      where: { publicationId: pub },
      select: { recipient: true, channel: true, state: true, detail: true },
    });
    const byKey = new Map(prior.map((d) => [d.channel + ":" + d.recipient, d]));
    const seen = new Set<string>();
    for (const d of v.deliveries || []) {
      const key = d.channel + ":" + d.recipient,
        old = byKey.get(key);
      requireThat(!seen.has(key), "Duplicate receipt");
      seen.add(key);
      if (j.kind === "VERIFY") {
        requireThat(
          d.channel === "ZALO" &&
            old?.state === "QUEUED" &&
            old.detail === d.detail &&
            ["QUEUED", "SENT", "UNKNOWN"].includes(d.state),
          "Invalid verification",
        );
      } else requireThat(!old || old.state === "FAILED", "Delivery already recorded");
      const where = {
        publicationId_recipient_channel: {
          publicationId: pub,
          recipient: d.recipient,
          channel: d.channel,
        },
      };
      await tx.classDelivery.upsert({ where, create: { publicationId: pub, ...d }, update: d });
    }
    if (!v.deliveries?.length && !issue) issue = "Thiếu xác nhận phát hành.";
  }
  const records = pub ? await tx.classDelivery.findMany({ where: { publicationId: pub } }) : [];
  const retry = records.some((d) => d.state === "FAILED"),
    unknown = records.some((d) => d.state === "UNKNOWN");
  const queued = records.some((d) => d.state === "QUEUED");
  if (v.more && j.attempts >= 100) issue = "Chưa hoàn tất phát hành. Cần đối soát.";
  const again =
    !issue &&
    !unknown &&
    (v.more || (retry && j.attempts < 4) || (!retry && queued && j.attempts < 100));
  if (!again && queued && !issue) issue = "Chưa có biên nhận Zalo. Cần đối soát.";
  if (unknown) issue = "Chưa rõ kết quả gửi. Cần đối soát.";
  if (!again && retry) issue = "Một phần phát hành lỗi. Cần đối soát.";
  const state = again ? "PENDING" : issue ? "REVIEW" : "DONE";
  await tx.classSyncJob.update({
    where: { id: j.id },
    data: {
      lease: null,
      state,
      kind: again && queued && !retry && !v.more ? "VERIFY" : j.kind,
      availableAt: new Date(Date.now() + (v.more ? 0 : queued && !retry ? 600000 : 120000)),
    },
  });
  if (j.kind === "READ") {
    if (issue && !v.invalidAssignment)
      Object.assign(updates, failedRead(c.readFailures, Date.now(), c.readIssue ?? "SOURCE"));
  } else if (j.kind !== "VERIFY" || issue) {
    if (issue) {
      updates.issue = issue;
    } else if (j.kind === "WRITE") {
      const publishReview = await tx.classSyncJob.findFirst({
        where: { classId: c.id, kind: { in: ["PUBLISH", "VERIFY"] }, state: "REVIEW" },
        select: { id: true },
      });
      if (!publishReview) updates.issue = null;
    } else {
      updates.issue = null;
    }
  }
  if (Object.keys(updates).length)
    await tx.classAssignment.update({ where: { id: c.id }, data: updates });
  if (v.invalidAssignment) await quarantine(tx, [c.id]);
  if (j.kind !== "READ" || issue) await audit(tx, c.id, j.actor, j.kind, { job: j.id, state, issue });
  return { ok: true };
}

export async function connector(branch: string, nonce: string, op: string, data: unknown) {
  if (op === "sync" || op === "pilot" || op === "claim") {
    const { mode } = z.object({ mode: modes }).parse(data);
    requireThat(classWebAllowsMode(mode), "Class Web đang bị giới hạn chế độ trên máy chủ.", 403);
  }
  return prisma.$transaction(
    async (tx) => {
      await lock(tx, branch);
      const old = await tx.classWebRequest.findUnique({ where: { branch } });
      const nonces = Object.entries((old?.nonces || {}) as Record<string, number>).filter(
        ([, stamp]) => Date.now() - stamp < 250000,
      );
      requireThat(!nonces.some(([k]) => k === nonce), "Replay", 409);
      const fresh = Object.fromEntries([...nonces, [nonce, Date.now()]]);
      await tx.classWebRequest.upsert({
        where: { branch },
        create: { branch, nonces: fresh },
        update: { nonces: fresh },
      });
      if (op === "sync" || op === "pilot")
        return sync(tx, branch, data, old?.directoryAt ?? null, op === "pilot");
      if (op === "claim") return claim(tx, branch, data, old?.directoryAt);
      if (op === "result") return finish(tx, branch, data, old?.directoryAt);
      throw new Error("Unknown operation");
    },
    { timeout: 20000 },
  );
}
