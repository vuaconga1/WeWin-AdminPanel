import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { canWrite } from "@/lib/page-access";
import type { SessionUser } from "@/lib/session";
import {
  canReviewTask,
  canSeeAllTasks,
  isSpaceManager,
  isSpaceMember,
  loadSpace,
  requireActor,
  requireStaffEmail,
  visibleSpaceIds,
} from "@/lib/wework/access";
import {
  derivedTaskState,
  isoDateOnly,
  LIST_TAKE,
  normalizeEmail,
  parseIsoDate,
  vnToday,
} from "@/lib/wework/constants";
import { WeworkError } from "@/lib/wework/error";
import type {
  myTasksQuerySchema,
  patchTaskSchema,
  saveListSchema,
  saveSpaceSchema,
  saveTaskSchema,
  spaceTasksQuerySchema,
  taskOpSchema,
} from "@/lib/wework/schemas";
import type { z } from "zod";

function version() {
  return randomUUID();
}

function emptyToNull(value?: string | null) {
  return value ? value : null;
}

const TASK_LIST_SELECT = {
  id: true,
  spaceId: true,
  listId: true,
  parentId: true,
  name: true,
  assignerEmail: true,
  assigneeEmail: true,
  startDate: true,
  dueDate: true,
  dueTime: true,
  status: true,
  starred: true,
  important: true,
  urgent: true,
  progressPercent: true,
  submittedAt: true,
  completedAt: true,
  versionToken: true,
  updatedAt: true,
} as const;

type TaskListRow = {
  id: string;
  spaceId: string;
  listId: string;
  parentId: string | null;
  name: string;
  assignerEmail: string;
  assigneeEmail: string;
  startDate: Date | null;
  dueDate: Date | null;
  dueTime: string | null;
  status: "open" | "review" | "done" | "failed";
  starred: boolean;
  important: boolean;
  urgent: boolean;
  progressPercent: number;
  submittedAt: Date | null;
  completedAt: Date | null;
  versionToken: string;
  updatedAt: Date;
};

export type TaskCard = ReturnType<typeof toCard>;

function toCard(task: TaskListRow, spaceName = "", listName = "") {
  const start = isoDateOnly(task.startDate);
  const due = isoDateOnly(task.dueDate);
  return {
    id: task.id,
    spaceId: task.spaceId,
    listId: task.listId,
    parentId: task.parentId || "",
    name: task.name,
    assignerEmail: task.assignerEmail,
    assigneeEmail: task.assigneeEmail,
    start,
    due,
    dueTime: task.dueTime || "",
    status: task.status,
    state: derivedTaskState({
      status: task.status,
      start,
      due,
      dueTime: task.dueTime,
      submittedAt: task.submittedAt,
      completedAt: task.completedAt,
    }),
    starred: task.starred,
    important: task.important,
    urgent: task.urgent,
    progressPercent: task.progressPercent,
    updated: task.versionToken,
    updatedAt: task.updatedAt.toISOString(),
    spaceName,
    listName,
  };
}

async function logActivity(
  spaceId: string,
  actorEmail: string,
  kind: string,
  summary: string,
  taskId?: string,
) {
  await prisma.weworkActivity.create({
    data: { spaceId, actorEmail, kind, summary: summary.slice(0, 300), taskId: taskId || null },
    select: { id: true },
  });
}

async function enqueueMail(
  tx: Pick<typeof prisma, "adminUser" | "weworkAssignmentMail">,
  rows: { taskId: string; email: string; actor: string; taskName: string; due: string; kind: string }[],
) {
  if (!rows.length) return;
  const emails = [...new Set(rows.map((r) => r.email))];
  const accounts = await tx.adminUser.findMany({
    where: { email: { in: emails } },
    select: { email: true },
    take: emails.length,
  });
  const allowed = new Set(accounts.map((a) => normalizeEmail(a.email || "")).filter(Boolean));
  const data = rows.filter((r) => allowed.has(r.email));
  if (!data.length) return;
  await tx.weworkAssignmentMail.createMany({ data, skipDuplicates: true });
}

export async function getWeworkBootstrap(user: SessionUser) {
  const actor = await requireActor(user);
  const spaceIds = await visibleSpaceIds(actor);
  const [people, spaces, assignedOpen] = await Promise.all([
    prisma.adminUser.findMany({
      where: { active: true },
      orderBy: { fullName: "asc" },
      take: 400,
      select: { email: true, fullName: true, username: true, position: true, hrTeams: true },
    }),
    spaceIds.length
      ? prisma.weworkSpace.findMany({
          where: { id: { in: spaceIds } },
          orderBy: [{ kind: "asc" }, { name: "asc" }],
          take: 300,
          select: {
            id: true,
            kind: true,
            name: true,
            ownerEmail: true,
            archived: true,
            startDate: true,
            dueDate: true,
            membersSeeAll: true,
            reviewEnabled: true,
            allowPercent: true,
            versionToken: true,
            members: { select: { email: true, role: true } },
          },
        })
      : Promise.resolve([]),
    prisma.weworkTask.count({
      where: { assigneeEmail: actor.email, status: { in: ["open", "review"] } },
    }),
  ]);
  return {
    user: { email: actor.email, name: actor.name, admin: actor.admin },
    today: vnToday(),
    assignedOpen,
    people: people.map((p) => ({
      email: normalizeEmail(p.email),
      name: p.fullName?.trim() || p.username,
      position: p.position,
      hrTeams: p.hrTeams,
    })),
    spaces: spaces.map((s) => ({
      id: s.id,
      kind: s.kind,
      name: s.name,
      ownerEmail: s.ownerEmail,
      archived: s.archived,
      start: isoDateOnly(s.startDate),
      due: isoDateOnly(s.dueDate),
      membersSeeAll: s.membersSeeAll,
      reviewEnabled: s.reviewEnabled,
      allowPercent: s.allowPercent,
      updated: s.versionToken,
      role: actor.admin || s.ownerEmail === actor.email || s.members.some((m) => m.email === actor.email && m.role === "manager")
        ? "manager"
        : "member",
      members: s.members,
    })),
  };
}

export async function saveSpace(user: SessionUser, input: z.infer<typeof saveSpaceSchema>) {
  const actor = await requireActor(user);
  if (input.id) {
    if (!canWrite(user, "wework.spaces", "update") && !canWrite(user, "wework.settings", "update")) {
      throw new WeworkError("FORBIDDEN", "Bạn không có quyền sửa phòng ban hoặc dự án.");
    }
    const space = await loadSpace(input.id);
    if (!isSpaceManager(actor, space)) throw new WeworkError("FORBIDDEN", "Chỉ quản lý mới sửa được.");
    if (input.updated && input.updated !== space.versionToken) {
      throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.");
    }
    const members = await normalizeMembers(input.members, actor.email);
    const token = version();
    await prisma.$transaction(async (tx) => {
      const result = await tx.weworkSpace.updateMany({
        where: { id: space.id, versionToken: space.versionToken },
        data: {
          name: input.name,
          description: input.description || "",
          startDate: input.start ? parseIsoDate(input.start) : null,
          dueDate: input.due ? parseIsoDate(input.due) : null,
          archived: input.archived ?? space.archived,
          reviewEnabled: input.reviewEnabled ?? space.reviewEnabled,
          reviewByAssigner: input.reviewByAssigner ?? space.reviewByAssigner,
          reviewerEmails: input.reviewerEmails ?? space.reviewerEmails,
          reviewSlaHours: input.reviewSlaHours === undefined ? space.reviewSlaHours : input.reviewSlaHours,
          allowPercent: input.allowPercent ?? space.allowPercent,
          membersSeeAll: input.membersSeeAll ?? space.membersSeeAll,
          allowAssigneeEdit: input.allowAssigneeEdit ?? space.allowAssigneeEdit,
          allowDelete: input.allowDelete ?? space.allowDelete,
          allowFail: input.allowFail ?? space.allowFail,
          versionToken: token,
        },
      });
      if (!result.count) throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.");
      await tx.weworkSpaceMember.deleteMany({ where: { spaceId: space.id } });
      if (members.length) await tx.weworkSpaceMember.createMany({ data: members.map((m) => ({ spaceId: space.id, ...m })) });
    });
    await logActivity(space.id, actor.email, "space.update", `Cập nhật ${input.name}`);
    return getSpaceDetail(user, space.id);
  }
  if (!canWrite(user, "wework.spaces", "create")) {
    throw new WeworkError("FORBIDDEN", "Bạn không có quyền tạo phòng ban hoặc dự án.");
  }
  const members = await normalizeMembers(input.members, actor.email);
  const created = await prisma.weworkSpace.create({
    data: {
      kind: input.kind,
      name: input.name,
      description: input.description || "",
      ownerEmail: actor.email,
      createdById: user.id,
      startDate: input.start ? parseIsoDate(input.start) : null,
      dueDate: input.due ? parseIsoDate(input.due) : null,
      reviewEnabled: input.reviewEnabled ?? false,
      reviewByAssigner: input.reviewByAssigner ?? true,
      reviewerEmails: input.reviewerEmails ?? [],
      reviewSlaHours: input.reviewSlaHours ?? null,
      allowPercent: input.allowPercent ?? false,
      membersSeeAll: input.membersSeeAll ?? false,
      allowAssigneeEdit: input.allowAssigneeEdit ?? false,
      allowDelete: input.allowDelete ?? true,
      allowFail: input.allowFail ?? false,
      versionToken: version(),
      members: { create: members },
      lists: { create: [{ name: "Chung", position: 0 }] },
    },
    select: { id: true },
  });
  await logActivity(created.id, actor.email, "space.create", `Tạo ${input.kind === "project" ? "dự án" : "phòng ban"} ${input.name}`);
  return getSpaceDetail(user, created.id);
}

async function normalizeMembers(
  members: { email: string; role: "manager" | "member" }[],
  ownerEmail: string,
) {
  const map = new Map<string, "manager" | "member">();
  map.set(ownerEmail, "manager");
  for (const member of members) {
    const email = await requireStaffEmail(member.email);
    map.set(email, member.role);
  }
  return [...map.entries()].map(([email, role]) => ({ email, role }));
}

export async function getSpaceDetail(user: SessionUser, spaceId: string) {
  const actor = await requireActor(user);
  const space = await prisma.weworkSpace.findUnique({
    where: { id: spaceId },
    select: {
      id: true,
      kind: true,
      name: true,
      description: true,
      ownerEmail: true,
      archived: true,
      startDate: true,
      dueDate: true,
      reviewEnabled: true,
      reviewByAssigner: true,
      reviewerEmails: true,
      reviewSlaHours: true,
      allowPercent: true,
      membersSeeAll: true,
      allowAssigneeEdit: true,
      allowDelete: true,
      allowFail: true,
      versionToken: true,
      members: { select: { email: true, role: true } },
      lists: {
        orderBy: { position: "asc" },
        take: 80,
        select: { id: true, name: true, position: true, closed: true },
      },
      fields: {
        orderBy: { position: "asc" },
        take: 40,
        select: { id: true, name: true, type: true, options: true, forResult: true, position: true },
      },
    },
  });
  if (!space) throw new WeworkError("NOT_FOUND", "Không tìm thấy phòng ban hoặc dự án.");
  const access = await loadSpace(spaceId);
  if (!actor.admin && !isSpaceMember(actor, access)) {
    const related = await prisma.weworkTask.findFirst({
      where: {
        spaceId,
        OR: [
          { assigneeEmail: actor.email },
          { assignerEmail: actor.email },
          { followers: { some: { email: actor.email } } },
        ],
      },
      select: { id: true },
    });
    if (!related) throw new WeworkError("FORBIDDEN", "Bạn không thuộc phòng ban hoặc dự án này.");
  }
  return {
    ...space,
    start: isoDateOnly(space.startDate),
    due: isoDateOnly(space.dueDate),
    updated: space.versionToken,
    canManage: isSpaceManager(actor, access),
    lists: space.lists,
    fields: space.fields,
  };
}

export async function saveList(user: SessionUser, input: z.infer<typeof saveListSchema>) {
  const actor = await requireActor(user);
  const space = await loadSpace(input.spaceId);
  if (!isSpaceManager(actor, space) || !canWrite(user, "wework.spaces", "update")) {
    throw new WeworkError("FORBIDDEN", "Chỉ quản lý mới sửa nhóm công việc.");
  }
  if (input.id) {
    const list = await prisma.weworkTaskList.findFirst({
      where: { id: input.id, spaceId: space.id },
      select: { id: true },
    });
    if (!list) throw new WeworkError("NOT_FOUND", "Không tìm thấy nhóm công việc.");
    await prisma.weworkTaskList.update({
      where: { id: list.id },
      data: { name: input.name, closed: input.closed ?? false },
    });
  } else {
    const last = await prisma.weworkTaskList.findFirst({
      where: { spaceId: space.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    await prisma.weworkTaskList.create({
      data: { spaceId: space.id, name: input.name, position: (last?.position ?? -1) + 1 },
    });
  }
  return getSpaceDetail(user, space.id);
}

export async function reorderLists(user: SessionUser, spaceId: string, ids: string[]) {
  const actor = await requireActor(user);
  const space = await loadSpace(spaceId);
  if (!isSpaceManager(actor, space)) throw new WeworkError("FORBIDDEN", "Chỉ quản lý mới sắp xếp nhóm công việc.");
  const lists = await prisma.weworkTaskList.findMany({
    where: { spaceId },
    select: { id: true },
    take: 80,
  });
  const known = new Set(lists.map((l) => l.id));
  if (ids.some((id) => !known.has(id))) throw new WeworkError("INVALID_INPUT", "Nhóm công việc không thuộc dự án này.");
  await prisma.$transaction(ids.map((id, position) => prisma.weworkTaskList.update({ where: { id }, data: { position } })));
  return getSpaceDetail(user, spaceId);
}

export async function listSpaceTasks(
  user: SessionUser,
  spaceId: string,
  query: z.infer<typeof spaceTasksQuerySchema>,
) {
  const actor = await requireActor(user);
  const space = await loadSpace(spaceId);
  if (!actor.admin && !isSpaceMember(actor, space)) {
    throw new WeworkError("FORBIDDEN", "Bạn không thuộc phòng ban hoặc dự án này.");
  }
  const where: Record<string, unknown> = canSeeAllTasks(actor, space)
    ? { spaceId }
    : {
        spaceId,
        OR: [
          { assigneeEmail: actor.email },
          { assignerEmail: actor.email },
          { followers: { some: { email: actor.email } } },
        ],
      };
  if (query.listId) where.listId = query.listId;
  if (query.status === "open" || query.status === "review" || query.status === "done" || query.status === "failed") {
    where.status = query.status;
  }
  if (query.q) where.name = { contains: query.q, mode: "insensitive" };
  if (query.from || query.to) {
    where.dueDate = {
      ...(query.from ? { gte: parseIsoDate(query.from) } : {}),
      ...(query.to ? { lte: parseIsoDate(query.to) } : {}),
    };
  }
  const take = query.view === "kanban" || query.view === "gantt" || query.view === "calendar" ? 200 : LIST_TAKE;
  const rows = await prisma.weworkTask.findMany({
    where: where as never,
    orderBy: [{ dueDate: "asc" }, { updatedAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: TASK_LIST_SELECT,
  });
  const extra = rows.length > take;
  const items = extra ? rows.slice(0, take) : rows;
  const lists = await prisma.weworkTaskList.findMany({
    where: { spaceId },
    select: { id: true, name: true },
    take: 80,
  });
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  let activities: { id: string; summary: string; actorEmail: string; createdAt: string; taskId: string }[] = [];
  if (query.view === "stream") {
    const feed = await prisma.weworkActivity.findMany({
      where: { spaceId },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: { id: true, summary: true, actorEmail: true, createdAt: true, taskId: true },
    });
    activities = feed.map((a) => ({
      id: a.id,
      summary: a.summary,
      actorEmail: a.actorEmail,
      createdAt: a.createdAt.toISOString(),
      taskId: a.taskId || "",
    }));
  }
  return {
    items: items.map((row) => toCard(row, "", listName.get(row.listId) || "")),
    next: extra ? items[items.length - 1]?.id || "" : "",
    activities,
  };
}

async function resolveAssigner(actorEmail: string, requested?: string) {
  if (!requested || requested === actorEmail) return actorEmail;
  const grant = await prisma.weworkDelegation.findUnique({
    where: { fromEmail_toEmail: { fromEmail: requested, toEmail: actorEmail } },
    select: { fromEmail: true },
  });
  if (!grant) throw new WeworkError("FORBIDDEN", "Bạn chưa được ủy quyền giao việc hộ người này.");
  return requested;
}

export async function createTasks(user: SessionUser, input: z.infer<typeof saveTaskSchema>) {
  const actor = await requireActor(user);
  if (!canWrite(user, "wework.spaces", "create") && !canWrite(user, "wework.my-tasks", "update")) {
    throw new WeworkError("FORBIDDEN", "Bạn không có quyền giao việc.");
  }
  const space = await loadSpace(input.spaceId);
  if (space.archived) throw new WeworkError("FORBIDDEN", "Phòng ban hoặc dự án đã đóng.");
  if (!actor.admin && !isSpaceMember(actor, space) && !canWrite(user, "wework.spaces", "create")) {
    throw new WeworkError("FORBIDDEN", "Bạn không giao việc trong phòng ban hoặc dự án này.");
  }
  const list = await prisma.weworkTaskList.findFirst({
    where: { id: input.listId, spaceId: space.id, closed: false },
    select: { id: true },
  });
  if (!list) throw new WeworkError("INVALID_INPUT", "Nhóm công việc không hợp lệ.");
  if (input.parentId) {
    const parent = await prisma.weworkTask.findFirst({
      where: { id: input.parentId, spaceId: space.id, parentId: null },
      select: { id: true },
    });
    if (!parent) throw new WeworkError("INVALID_PARENT", "Công việc cha phải cùng phòng ban/dự án và ở cấp chính.");
  }
  const assigner = await resolveAssigner(actor.email, input.assignerEmail);
  const assignees = [
    ...new Set(
      (input.assigneeEmails.length ? input.assigneeEmails : [input.assigneeEmail!]).map(normalizeEmail),
    ),
  ];
  for (const email of assignees) await requireStaffEmail(email);
  const followers = [...new Set(input.followerEmails.map(normalizeEmail))];
  for (const email of followers) await requireStaffEmail(email);
  const createdIds: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const assigneeEmail of assignees) {
      const id = randomUUID();
      createdIds.push(id);
      await tx.weworkTask.create({
        data: {
          id,
          spaceId: space.id,
          listId: list.id,
          parentId: emptyToNull(input.parentId),
          name: input.name,
          description: input.description || "",
          createdById: user.id,
          assignerEmail: assigner,
          assigneeEmail,
          startDate: input.start ? parseIsoDate(input.start) : null,
          dueDate: input.due ? parseIsoDate(input.due) : null,
          dueTime: emptyToNull(input.dueTime),
          important: !!input.important,
          urgent: !!input.urgent,
          starred: !!input.starred,
          versionToken: version(),
          followers: {
            create: followers.filter((email) => email !== assigneeEmail).map((email) => ({ email })),
          },
        },
        select: { id: true },
      });
      if (input.dependsOnIds.length) {
        await tx.weworkTaskDependency.createMany({
          data: input.dependsOnIds.map((dependsOnId) => ({ taskId: id, dependsOnId })),
          skipDuplicates: true,
        });
      }
      if (input.customValues.length) {
        await tx.weworkCustomFieldValue.createMany({
          data: input.customValues.map((v) => ({ fieldId: v.fieldId, taskId: id, value: v.value })),
        });
      }
      if (input.recurrence) {
        await tx.weworkRecurrence.create({
          data: {
            taskId: id,
            cadence: input.recurrence,
            nextRunAt: new Date(),
            active: true,
          },
        });
      }
      await enqueueMail(tx, [
        {
          taskId: id,
          email: assigneeEmail,
          actor: actor.name,
          taskName: input.name,
          due: input.due || "",
          kind: "assign",
        },
        ...followers
          .filter((email) => email !== assigneeEmail)
          .map((email) => ({
            taskId: id,
            email,
            actor: actor.name,
            taskName: input.name,
            due: input.due || "",
            kind: "follow",
          })),
      ]);
    }
  });
  await logActivity(space.id, actor.email, "task.create", `Giao việc ${input.name}`, createdIds[0]);
  return { ids: createdIds, task: await getTaskDetail(user, createdIds[0]) };
}

async function loadTaskForActor(user: SessionUser, taskId: string) {
  const actor = await requireActor(user);
  const task = await prisma.weworkTask.findUnique({
    where: { id: taskId },
    select: {
      ...TASK_LIST_SELECT,
      description: true,
      resultText: true,
      createdById: true,
      reviewDueAt: true,
      followers: { select: { email: true } },
    },
  });
  if (!task) throw new WeworkError("NOT_FOUND", "Không tìm thấy công việc.");
  const space = await loadSpace(task.spaceId);
  const involved =
    actor.admin ||
    canSeeAllTasks(actor, space) ||
    task.assigneeEmail === actor.email ||
    task.assignerEmail === actor.email ||
    task.followers.some((f) => f.email === actor.email) ||
    task.createdById === user.id;
  if (!involved) throw new WeworkError("FORBIDDEN", "Bạn không có quyền xem công việc này.");
  return { actor, task, space };
}

export async function getTaskDetail(user: SessionUser, taskId: string) {
  const { actor, task, space } = await loadTaskForActor(user, taskId);
  const [children, checklists, comments, attachments, fields, deps, recurrence] = await Promise.all([
    prisma.weworkTask.findMany({
      where: { parentId: task.id },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: TASK_LIST_SELECT,
    }),
    prisma.weworkChecklist.findMany({
      where: { taskId: task.id },
      orderBy: { position: "asc" },
      take: 20,
      select: {
        id: true,
        title: true,
        items: {
          orderBy: { position: "asc" },
          take: 50,
          select: { id: true, title: true, done: true, assigneeEmail: true },
        },
      },
    }),
    prisma.weworkComment.findMany({
      where: { taskId: task.id },
      orderBy: { createdAt: "asc" },
      take: 80,
      select: { id: true, authorEmail: true, body: true, createdAt: true },
    }),
    prisma.weworkAttachment.findMany({
      where: { taskId: task.id },
      orderBy: { createdAt: "asc" },
      take: 20,
      select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true },
    }),
    prisma.weworkCustomField.findMany({
      where: { spaceId: task.spaceId },
      orderBy: { position: "asc" },
      take: 40,
      select: {
        id: true,
        name: true,
        type: true,
        options: true,
        forResult: true,
        values: { where: { taskId: task.id }, select: { value: true }, take: 1 },
      },
    }),
    prisma.weworkTaskDependency.findMany({
      where: { taskId: task.id },
      take: 20,
      select: { dependsOnId: true, dependsOn: { select: { name: true, status: true } } },
    }),
    prisma.weworkRecurrence.findUnique({
      where: { taskId: task.id },
      select: { cadence: true, active: true, nextRunAt: true },
    }),
  ]);
  const canManage = isSpaceManager(actor, space) || task.assignerEmail === actor.email || task.createdById === user.id;
  const canEdit =
    canManage ||
    (space.allowAssigneeEdit && task.assigneeEmail === actor.email && canWrite(user, "wework.my-tasks", "update"));
  return {
    ...toCard(task),
    description: task.description,
    resultText: task.resultText,
    followers: task.followers.map((f) => f.email),
    children: children.map((row) => toCard(row)),
    checklists,
    comments: comments.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
    attachments: attachments.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
    fields: fields.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      options: f.options,
      forResult: f.forResult,
      value: f.values[0]?.value || "",
    })),
    dependencies: deps.map((d) => ({
      id: d.dependsOnId,
      name: d.dependsOn.name,
      status: d.dependsOn.status,
    })),
    recurrence: recurrence
      ? { cadence: recurrence.cadence, active: recurrence.active, nextRunAt: recurrence.nextRunAt.toISOString() }
      : null,
    canEdit,
    canManage,
    canReview: canReviewTask(actor, space, task),
    canComplete: task.assigneeEmail === actor.email,
    space: {
      allowPercent: space.allowPercent,
      allowFail: space.allowFail,
      reviewEnabled: space.reviewEnabled,
      allowDelete: space.allowDelete,
    },
  };
}

export async function patchTask(user: SessionUser, taskId: string, input: z.infer<typeof patchTaskSchema>) {
  const { actor, task, space } = await loadTaskForActor(user, taskId);
  const canManage = isSpaceManager(actor, space) || task.assignerEmail === actor.email || task.createdById === user.id;
  const assigneeEdit = space.allowAssigneeEdit && task.assigneeEmail === actor.email;
  if (!canManage && !assigneeEdit) throw new WeworkError("FORBIDDEN", "Bạn không có quyền sửa công việc này.");
  if (input.updated !== task.versionToken) {
    throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.");
  }
  if (input.assigneeEmail) await requireStaffEmail(input.assigneeEmail, task.assigneeEmail);
  if (input.listId) {
    const list = await prisma.weworkTaskList.findFirst({
      where: { id: input.listId, spaceId: space.id },
      select: { id: true },
    });
    if (!list) throw new WeworkError("INVALID_INPUT", "Nhóm công việc không hợp lệ.");
  }
  if (!space.allowPercent && input.progressPercent != null) {
    throw new WeworkError("FORBIDDEN", "Phòng ban/dự án chưa bật phần trăm hoàn thành.");
  }
  const token = version();
  const result = await prisma.weworkTask.updateMany({
    where: { id: task.id, versionToken: task.versionToken },
    data: {
      name: input.name ?? task.name,
      description: input.description ?? task.description,
      assigneeEmail: input.assigneeEmail ?? task.assigneeEmail,
      listId: input.listId ?? task.listId,
      startDate: input.start === undefined ? task.startDate : input.start ? parseIsoDate(input.start) : null,
      dueDate: input.due === undefined ? task.dueDate : input.due ? parseIsoDate(input.due) : null,
      dueTime: input.dueTime === undefined ? task.dueTime : emptyToNull(input.dueTime),
      important: input.important ?? task.important,
      urgent: input.urgent ?? task.urgent,
      starred: input.starred ?? task.starred,
      progressPercent: input.progressPercent ?? task.progressPercent,
      resultText: input.resultText ?? task.resultText,
      versionToken: token,
    },
  });
  if (!result.count) throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.");
  if (input.assigneeEmail && input.assigneeEmail !== task.assigneeEmail) {
    await prisma.$transaction(async (tx) => {
      await enqueueMail(tx, [
        {
          taskId: task.id,
          email: input.assigneeEmail!,
          actor: actor.name,
          taskName: input.name ?? task.name,
          due: input.due ?? isoDateOnly(task.dueDate),
          kind: "assign",
        },
      ]);
    });
  }
  await logActivity(space.id, actor.email, "task.update", `Cập nhật ${input.name ?? task.name}`, task.id);
  return getTaskDetail(user, task.id);
}

export async function deleteTask(user: SessionUser, taskId: string) {
  const { actor, task, space } = await loadTaskForActor(user, taskId);
  const canManage = isSpaceManager(actor, space) || task.assignerEmail === actor.email || task.createdById === user.id;
  if (!canManage || !canWrite(user, "wework.spaces", "delete")) {
    throw new WeworkError("FORBIDDEN", "Bạn không có quyền xóa công việc này.");
  }
  if (!space.allowDelete && !actor.admin) throw new WeworkError("FORBIDDEN", "Phòng ban/dự án không cho xóa công việc.");
  await prisma.weworkTask.delete({ where: { id: task.id } });
  await logActivity(space.id, actor.email, "task.delete", `Xóa ${task.name}`);
  return { ok: true };
}

export async function runTaskOp(user: SessionUser, taskId: string, input: z.infer<typeof taskOpSchema>) {
  const { actor, task, space } = await loadTaskForActor(user, taskId);
  if (input.op === "complete") {
    if (input.updated !== task.versionToken) throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại.");
    if (task.assigneeEmail !== actor.email && !isSpaceManager(actor, space)) {
      throw new WeworkError("FORBIDDEN", "Chỉ người nhận việc được báo hoàn thành.");
    }
    const blocked = await prisma.weworkTaskDependency.findFirst({
      where: { taskId: task.id, dependsOn: { status: { not: "done" } } },
      select: { dependsOnId: true },
    });
    if (blocked) throw new WeworkError("BLOCKED", "Cần hoàn thành công việc phụ thuộc trước.");
    const managers = space.members.filter((m) => m.role === "manager").map((m) => m.email);
    const nextStatus = space.reviewEnabled ? "review" : "done";
    const now = new Date();
    const reviewDueAt =
      nextStatus === "review" && space.reviewSlaHours
        ? new Date(now.getTime() + space.reviewSlaHours * 3600_000)
        : null;
    await prisma.$transaction(async (tx) => {
      const result = await tx.weworkTask.updateMany({
        where: { id: task.id, versionToken: task.versionToken },
        data: {
          status: nextStatus,
          submittedAt: now,
          completedAt: nextStatus === "done" ? now : null,
          reviewDueAt,
          progressPercent: nextStatus === "done" ? 100 : task.progressPercent,
          versionToken: version(),
        },
      });
      if (!result.count) throw new WeworkError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại.");
      if (nextStatus === "review") {
        const reviewers = [
          ...(space.reviewByAssigner ? [task.assignerEmail] : []),
          ...space.reviewerEmails.map(normalizeEmail),
          ...managers,
        ];
        await enqueueMail(
          tx,
          [...new Set(reviewers)].map((email) => ({
            taskId: task.id,
            email,
            actor: actor.name,
            taskName: task.name,
            due: isoDateOnly(task.dueDate),
            kind: "review",
          })),
        );
      }
    });
    await logActivity(space.id, actor.email, "task.complete", nextStatus === "review" ? `Gửi đánh giá ${task.name}` : `Hoàn thành ${task.name}`, task.id);
    return getTaskDetail(user, task.id);
  }
  if (input.op === "review") {
    if (!canReviewTask(actor, space, task)) throw new WeworkError("FORBIDDEN", "Bạn không có quyền đánh giá.");
    if (task.status !== "review") throw new WeworkError("INVALID_INPUT", "Công việc không chờ đánh giá.");
    const now = new Date();
    await prisma.weworkTask.updateMany({
      where: { id: task.id, versionToken: task.versionToken },
      data: input.accept
        ? { status: "done", completedAt: task.submittedAt || now, versionToken: version(), progressPercent: 100 }
        : { status: "open", submittedAt: null, reviewDueAt: null, versionToken: version() },
    });
    if (input.note) {
      await prisma.weworkComment.create({
        data: { taskId: task.id, authorEmail: actor.email, body: input.note },
      });
    }
    await logActivity(space.id, actor.email, "task.review", input.accept ? `Duyệt ${task.name}` : `Trả lại ${task.name}`, task.id);
    return getTaskDetail(user, task.id);
  }
  if (input.op === "fail") {
    if (!space.allowFail) throw new WeworkError("FORBIDDEN", "Phòng ban/dự án chưa bật đánh dấu thất bại.");
    if (!isSpaceManager(actor, space) && task.assignerEmail !== actor.email) {
      throw new WeworkError("FORBIDDEN", "Bạn không có quyền đánh dấu thất bại.");
    }
    await prisma.weworkTask.update({
      where: { id: task.id },
      data: { status: "failed", versionToken: version() },
    });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "reopen") {
    if (!isSpaceManager(actor, space) && task.assignerEmail !== actor.email) {
      throw new WeworkError("FORBIDDEN", "Bạn không có quyền mở lại công việc.");
    }
    await prisma.weworkTask.update({
      where: { id: task.id },
      data: { status: "open", completedAt: null, submittedAt: null, versionToken: version() },
    });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "followers") {
    if (!isSpaceManager(actor, space) && task.assignerEmail !== actor.email && task.assigneeEmail !== actor.email) {
      throw new WeworkError("FORBIDDEN", "Bạn không có quyền sửa người theo dõi.");
    }
    const emails = [...new Set(input.emails.map(normalizeEmail))];
    for (const email of emails) await requireStaffEmail(email);
    await prisma.$transaction(async (tx) => {
      await tx.weworkTaskFollower.deleteMany({ where: { taskId: task.id } });
      if (emails.length) await tx.weworkTaskFollower.createMany({ data: emails.map((email) => ({ taskId: task.id, email })) });
    });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "comment") {
    await prisma.weworkComment.create({
      data: { taskId: task.id, authorEmail: actor.email, body: input.body },
    });
    await logActivity(space.id, actor.email, "task.comment", `Bình luận ${task.name}`, task.id);
    return getTaskDetail(user, task.id);
  }
  if (input.op === "checklist") {
    const last = await prisma.weworkChecklist.findFirst({
      where: { taskId: task.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    await prisma.weworkChecklist.create({
      data: { taskId: task.id, title: input.title, position: (last?.position ?? -1) + 1 },
    });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "checklist-item") {
    const checklist = await prisma.weworkChecklist.findFirst({
      where: { id: input.checklistId, taskId: task.id },
      select: { id: true },
    });
    if (!checklist) throw new WeworkError("NOT_FOUND", "Không tìm thấy checklist.");
    if (input.assigneeEmail) await requireStaffEmail(input.assigneeEmail);
    const last = await prisma.weworkChecklistItem.findFirst({
      where: { checklistId: checklist.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    await prisma.weworkChecklistItem.create({
      data: {
        checklistId: checklist.id,
        title: input.title,
        assigneeEmail: emptyToNull(input.assigneeEmail),
        position: (last?.position ?? -1) + 1,
      },
    });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "toggle-item") {
    const item = await prisma.weworkChecklistItem.findFirst({
      where: { id: input.itemId, checklist: { taskId: task.id } },
      select: { id: true },
    });
    if (!item) throw new WeworkError("NOT_FOUND", "Không tìm thấy mục checklist.");
    await prisma.weworkChecklistItem.update({ where: { id: item.id }, data: { done: input.done } });
    return getTaskDetail(user, task.id);
  }
  if (input.op === "duplicate") {
    const spaceId = input.spaceId || task.spaceId;
    const target = await loadSpace(spaceId);
    if (!isSpaceMember(actor, target) && !actor.admin) throw new WeworkError("FORBIDDEN", "Không nhân bản sang phòng ban này.");
    const listId =
      input.listId ||
      (await prisma.weworkTaskList.findFirst({
        where: { spaceId, closed: false },
        orderBy: { position: "asc" },
        select: { id: true },
      }))?.id;
    if (!listId) throw new WeworkError("INVALID_INPUT", "Không có nhóm công việc để nhân bản.");
    const copy = await prisma.weworkTask.create({
      data: {
        spaceId,
        listId,
        name: task.name,
        description: task.description,
        createdById: user.id,
        assignerEmail: actor.email,
        assigneeEmail: task.assigneeEmail,
        startDate: task.startDate,
        dueDate: task.dueDate,
        dueTime: task.dueTime,
        important: task.important,
        urgent: task.urgent,
        versionToken: version(),
      },
      select: { id: true },
    });
    return { ids: [copy.id], task: await getTaskDetail(user, copy.id) };
  }
  if (input.op === "fields") {
    const fields = await prisma.weworkCustomField.findMany({
      where: { spaceId: space.id, id: { in: input.values.map((v) => v.fieldId) } },
      select: { id: true },
      take: 40,
    });
    const allowed = new Set(fields.map((f) => f.id));
    await prisma.$transaction(
      input.values
        .filter((v) => allowed.has(v.fieldId))
        .map((v) =>
          prisma.weworkCustomFieldValue.upsert({
            where: { fieldId_taskId: { fieldId: v.fieldId, taskId: task.id } },
            update: { value: v.value },
            create: { fieldId: v.fieldId, taskId: task.id, value: v.value },
          }),
        ),
    );
    return getTaskDetail(user, task.id);
  }
  if (input.op === "depend") {
    if (input.dependsOnId === task.id) throw new WeworkError("INVALID_INPUT", "Không phụ thuộc chính mình.");
    const other = await prisma.weworkTask.findFirst({
      where: { id: input.dependsOnId, spaceId: space.id },
      select: { id: true },
    });
    if (!other) throw new WeworkError("NOT_FOUND", "Không tìm thấy công việc phụ thuộc.");
    await prisma.weworkTaskDependency.createMany({
      data: [{ taskId: task.id, dependsOnId: other.id }],
      skipDuplicates: true,
    });
    return getTaskDetail(user, task.id);
  }
  throw new WeworkError("INVALID_INPUT", "Thao tác không hỗ trợ.");
}

function dueGroup(due: string, today: string) {
  if (!due) return "Không thời hạn";
  if (due < today) return "Trước đây";
  if (due === today) return "Hôm nay";
  const tomorrow = new Date(`${today}T00:00:00+07:00`);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tmr = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(tomorrow);
  if (due === tmr) return "Ngày mai";
  const week = new Date(`${today}T00:00:00+07:00`);
  week.setDate(week.getDate() + 7);
  const weekIso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(week);
  if (due <= weekIso) return "7 ngày tới";
  return "Trong tương lai";
}

export async function listMyTasks(user: SessionUser, query: z.infer<typeof myTasksQuerySchema>) {
  const actor = await requireActor(user);
  const today = vnToday();
  const spaceIds = await visibleSpaceIds(actor);
  let where: Record<string, unknown> = {};
  if (query.scope === "assigned") where = { assigneeEmail: actor.email };
  else if (query.scope === "assigned-by") where = { assignerEmail: actor.email };
  else if (query.scope === "following") {
    where = {
      followers: { some: { email: actor.email } },
      assigneeEmail: { not: actor.email },
      assignerEmail: { not: actor.email },
    };
  } else {
    where = { spaceId: { in: spaceIds.length ? spaceIds : ["__none__"] } };
  }
  if (query.spaceId) where.spaceId = query.spaceId;
  if (query.q) where.name = { contains: query.q, mode: "insensitive" };
  if (query.status === "open" || query.status === "review" || query.status === "done" || query.status === "failed") {
    where.status = query.status;
  }
  const rows = await prisma.weworkTask.findMany({
    where: where as never,
    orderBy: [{ dueDate: "asc" }, { id: "desc" }],
    take: LIST_TAKE + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: { ...TASK_LIST_SELECT, space: { select: { name: true } }, list: { select: { name: true } } },
  });
  const extra = rows.length > LIST_TAKE;
  let items = (extra ? rows.slice(0, LIST_TAKE) : rows).map((row) =>
    toCard(row, row.space.name, row.list.name),
  );
  if (query.status === "overdue") items = items.filter((t) => t.state === "overdue");
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    let key = "Khác";
    if (query.groupBy === "due") key = dueGroup(item.due, today);
    else if (query.groupBy === "status") key = item.state;
    else if (query.groupBy === "start") key = item.start || "Không phân loại";
    else if (query.groupBy === "assigner") key = item.assignerEmail;
    else if (query.groupBy === "assignee") key = item.assigneeEmail;
    else key = item.spaceName || item.spaceId;
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
  }
  return {
    today,
    items,
    groups: [...groups.entries()].map(([label, tasks]) => ({ label, tasks })),
    next: extra ? items[items.length - 1]?.id || "" : "",
  };
}
