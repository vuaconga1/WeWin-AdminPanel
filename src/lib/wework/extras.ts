import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { canWrite } from "@/lib/page-access";
import type { SessionUser } from "@/lib/session";
import {
  isSpaceManager,
  loadSpace,
  requireActor,
  requireStaffEmail,
  visibleSpaceIds,
} from "@/lib/wework/access";
import {
  ALLOWED_FILE_TYPES,
  MAX_DELEGATES,
  MAX_FILE_BYTES,
  isoDateOnly,
  normalizeEmail,
  parseIsoDate,
} from "@/lib/wework/constants";
import { downloadWeworkFile, isWeworkDriveConfigured, uploadWeworkFile } from "@/lib/wework/drive";
import { WeworkError } from "@/lib/wework/error";
import { getSpaceDetail, getTaskDetail } from "@/lib/wework/service";
import type {
  importTasksSchema,
  saveDelegatesSchema,
  saveFieldSchema,
  saveTemplateSchema,
  saveViewSchema,
} from "@/lib/wework/schemas";
import type { z } from "zod";

export async function saveCustomField(user: SessionUser, input: z.infer<typeof saveFieldSchema>) {
  const actor = await requireActor(user);
  const space = await loadSpace(input.spaceId);
  if (
    !isSpaceManager(actor, space) ||
    (!canWrite(user, "wework.settings", "update") && !canWrite(user, "wework.spaces", "update"))
  ) {
    throw new WeworkError("FORBIDDEN", "Chỉ quản lý mới thiết lập trường tùy chỉnh.");
  }
  if (input.type === "select" && !input.options.length) {
    throw new WeworkError("INVALID_INPUT", "Trường lựa chọn cần ít nhất một giá trị.");
  }
  if (input.id) {
    await prisma.weworkCustomField.updateMany({
      where: { id: input.id, spaceId: space.id },
      data: { name: input.name, type: input.type, options: input.options, forResult: !!input.forResult },
    });
  } else {
    const last = await prisma.weworkCustomField.findFirst({
      where: { spaceId: space.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    await prisma.weworkCustomField.create({
      data: {
        spaceId: space.id,
        name: input.name,
        type: input.type,
        options: input.options,
        forResult: !!input.forResult,
        position: (last?.position ?? -1) + 1,
      },
    });
  }
  return getSpaceDetail(user, space.id);
}

export async function saveDelegates(user: SessionUser, input: z.infer<typeof saveDelegatesSchema>) {
  const actor = await requireActor(user);
  const emails = [...new Set(input.emails.map(normalizeEmail))].filter((email) => email !== actor.email);
  if (emails.length > MAX_DELEGATES) throw new WeworkError("INVALID_INPUT", "Ủy quyền tối đa 10 người.");
  for (const email of emails) await requireStaffEmail(email);
  await prisma.$transaction(async (tx) => {
    await tx.weworkDelegation.deleteMany({ where: { fromEmail: actor.email } });
    if (emails.length) {
      await tx.weworkDelegation.createMany({
        data: emails.map((toEmail) => ({ fromEmail: actor.email, toEmail })),
      });
    }
  });
  return listDelegates(user);
}

export async function listDelegates(user: SessionUser) {
  const actor = await requireActor(user);
  const [mine, granted] = await Promise.all([
    prisma.weworkDelegation.findMany({
      where: { fromEmail: actor.email },
      select: { toEmail: true },
      take: MAX_DELEGATES,
    }),
    prisma.weworkDelegation.findMany({
      where: { toEmail: actor.email },
      select: { fromEmail: true },
      take: 50,
    }),
  ]);
  return { delegates: mine.map((r) => r.toEmail), principals: granted.map((r) => r.fromEmail) };
}

export async function listViews(user: SessionUser) {
  const actor = await requireActor(user);
  const rows = await prisma.weworkSavedView.findMany({
    where: { userEmail: actor.email },
    orderBy: { updatedAt: "desc" },
    take: 30,
    select: { id: true, name: true, layout: true, scope: true, groupBy: true, filters: true },
  });
  return { items: rows };
}

export async function saveView(user: SessionUser, input: z.infer<typeof saveViewSchema>) {
  const actor = await requireActor(user);
  if (input.id) {
    const updated = await prisma.weworkSavedView.updateMany({
      where: { id: input.id, userEmail: actor.email },
      data: {
        name: input.name,
        layout: input.layout,
        scope: input.scope,
        groupBy: input.groupBy,
        filters: input.filters,
      },
    });
    if (!updated.count) throw new WeworkError("NOT_FOUND", "Không tìm thấy view.");
  } else {
    await prisma.weworkSavedView.create({
      data: {
        userEmail: actor.email,
        name: input.name,
        layout: input.layout,
        scope: input.scope,
        groupBy: input.groupBy,
        filters: input.filters,
      },
    });
  }
  return listViews(user);
}

export async function deleteView(user: SessionUser, id: string) {
  const actor = await requireActor(user);
  await prisma.weworkSavedView.deleteMany({ where: { id, userEmail: actor.email } });
  return listViews(user);
}

export async function getReports(user: SessionUser, spaceId?: string) {
  const actor = await requireActor(user);
  if (!canWrite(user, "wework.reports", "update") && !user.pages?.includes("wework.reports") && !actor.admin) {
    // read access is page visibility; requirePanelApi already checked page.
  }
  const spaceIds = spaceId ? [spaceId] : await visibleSpaceIds(actor);
  if (spaceId) {
    const space = await loadSpace(spaceId);
    if (!actor.admin && !isSpaceManager(actor, space) && !space.members.some((m) => m.email === actor.email)) {
      throw new WeworkError("FORBIDDEN", "Bạn không xem được báo cáo này.");
    }
  }
  const tasks = await prisma.weworkTask.findMany({
    where: {
      spaceId: { in: spaceIds.length ? spaceIds : ["__none__"] },
      ...(actor.admin || !spaceId ? {} : {}),
    },
    take: 2000,
    select: {
      assigneeEmail: true,
      status: true,
      dueDate: true,
      dueTime: true,
      submittedAt: true,
      completedAt: true,
      startDate: true,
    },
  });
  const byPerson = new Map<string, { total: number; done: number; overdue: number; review: number }>();
  const today = new Date();
  for (const task of tasks) {
    const row = byPerson.get(task.assigneeEmail) || { total: 0, done: 0, overdue: 0, review: 0 };
    row.total += 1;
    if (task.status === "done") row.done += 1;
    if (task.status === "review") row.review += 1;
    if (task.status !== "done" && task.dueDate) {
      const due = `${isoDateOnly(task.dueDate)}T${task.dueTime || "23:59:59"}+07:00`;
      if (today.getTime() > new Date(due).getTime()) row.overdue += 1;
    }
    byPerson.set(task.assigneeEmail, row);
  }
  const staff = await prisma.adminUser.findMany({
    where: { email: { in: [...byPerson.keys()] } },
    select: { email: true, fullName: true, username: true },
    take: 400,
  });
  const names = new Map(staff.map((s) => [s.email, s.fullName?.trim() || s.username]));
  const members = [...byPerson.entries()].map(([email, stats]) => ({
    email,
    name: names.get(email) || email,
    ...stats,
    doneRate: stats.total ? Math.round((stats.done * 100) / stats.total) : 0,
  }));
  return {
    total: tasks.length,
    done: tasks.filter((t) => t.status === "done").length,
    review: tasks.filter((t) => t.status === "review").length,
    members: members.sort((a, b) => b.total - a.total),
  };
}

export async function exportTasksCsv(user: SessionUser, spaceId: string) {
  const actor = await requireActor(user);
  const space = await loadSpace(spaceId);
  if (!actor.admin && !isSpaceManager(actor, space) && !space.membersSeeAll) {
    throw new WeworkError("FORBIDDEN", "Bạn không xuất được công việc phòng ban/dự án này.");
  }
  const rows = await prisma.weworkTask.findMany({
    where: { spaceId },
    orderBy: [{ listId: "asc" }, { dueDate: "asc" }],
    take: 2000,
    select: {
      name: true,
      assigneeEmail: true,
      assignerEmail: true,
      startDate: true,
      dueDate: true,
      dueTime: true,
      status: true,
      list: { select: { name: true } },
    },
  });
  const header = "Tên,Nhóm,Người nhận,Người giao,Bắt đầu,Hạn,Giờ,Trạng thái";
  const lines = rows.map((r) =>
    [r.name, r.list.name, r.assigneeEmail, r.assignerEmail, isoDateOnly(r.startDate), isoDateOnly(r.dueDate), r.dueTime || "", r.status]
      .map((v) => `"${String(v).replaceAll('"', '""')}"`)
      .join(","),
  );
  return "\uFEFF" + [header, ...lines].join("\n");
}

export async function importTasksCsv(user: SessionUser, input: z.infer<typeof importTasksSchema>) {
  const actor = await requireActor(user);
  const space = await loadSpace(input.spaceId);
  if (!isSpaceManager(actor, space) && !canWrite(user, "wework.spaces", "create")) {
    throw new WeworkError("FORBIDDEN", "Bạn không nhập được công việc.");
  }
  const list = await prisma.weworkTaskList.findFirst({
    where: { id: input.listId, spaceId: space.id },
    select: { id: true },
  });
  if (!list) throw new WeworkError("INVALID_INPUT", "Nhóm công việc không hợp lệ.");
  const lines = input.csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const body = lines[0]?.toLowerCase().includes("tên") || lines[0]?.toLowerCase().includes("name") ? lines.slice(1) : lines;
  if (body.length > 200) throw new WeworkError("INVALID_INPUT", "Mỗi lần nhập tối đa 200 dòng.");
  let created = 0;
  for (const line of body) {
    const cols = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
    const name = cols[0];
    const assignee = normalizeEmail(cols[1] || "");
    if (!name || !assignee) continue;
    await requireStaffEmail(assignee);
    const due = cols[2] && /^\d{4}-\d{2}-\d{2}$/.test(cols[2]) ? cols[2] : "";
    await prisma.weworkTask.create({
      data: {
        spaceId: space.id,
        listId: list.id,
        name: name.slice(0, 155),
        createdById: user.id,
        assignerEmail: actor.email,
        assigneeEmail: assignee,
        dueDate: due ? parseIsoDate(due) : null,
        versionToken: randomUUID(),
      },
    });
    created += 1;
  }
  return { created };
}

export async function listTemplates(user: SessionUser) {
  await requireActor(user);
  const rows = await prisma.weworkTemplate.findMany({
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: { id: true, name: true, kind: true, updatedAt: true },
  });
  return { items: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })) };
}

export async function saveTemplate(user: SessionUser, input: z.infer<typeof saveTemplateSchema>) {
  const actor = await requireActor(user);
  const space = await loadSpace(input.spaceId);
  if (!isSpaceManager(actor, space)) throw new WeworkError("FORBIDDEN", "Chỉ quản lý mới lưu mẫu.");
  const [detail, lists, tasks] = await Promise.all([
    prisma.weworkSpace.findUniqueOrThrow({
      where: { id: space.id },
      select: { kind: true, description: true, reviewEnabled: true, allowPercent: true, membersSeeAll: true },
    }),
    prisma.weworkTaskList.findMany({
      where: { spaceId: space.id },
      orderBy: { position: "asc" },
      take: 80,
      select: { name: true, position: true },
    }),
    prisma.weworkTask.findMany({
      where: { spaceId: space.id, parentId: null },
      take: 200,
      select: { name: true, description: true, list: { select: { name: true } } },
    }),
  ]);
  await prisma.weworkTemplate.create({
    data: {
      name: input.name,
      kind: detail.kind,
      createdById: user.id,
      payload: { space: detail, lists, tasks },
    },
  });
  return listTemplates(user);
}

export async function applyTemplate(user: SessionUser, templateId: string, name?: string) {
  const actor = await requireActor(user);
  if (!canWrite(user, "wework.spaces", "create")) {
    throw new WeworkError("FORBIDDEN", "Bạn không có quyền tạo từ mẫu.");
  }
  const template = await prisma.weworkTemplate.findUnique({
    where: { id: templateId },
    select: { name: true, kind: true, payload: true },
  });
  if (!template) throw new WeworkError("NOT_FOUND", "Không tìm thấy mẫu.");
  const payload = template.payload as {
    space?: { description?: string; reviewEnabled?: boolean; allowPercent?: boolean; membersSeeAll?: boolean };
    lists?: { name: string; position: number }[];
    tasks?: { name: string; description: string; list: { name: string } }[];
  };
  const space = await prisma.weworkSpace.create({
    data: {
      kind: template.kind,
      name: name || template.name,
      description: payload.space?.description || "",
      ownerEmail: actor.email,
      createdById: user.id,
      reviewEnabled: !!payload.space?.reviewEnabled,
      allowPercent: !!payload.space?.allowPercent,
      membersSeeAll: !!payload.space?.membersSeeAll,
      versionToken: randomUUID(),
      members: { create: [{ email: actor.email, role: "manager" }] },
    },
    select: { id: true },
  });
  const lists = payload.lists?.length ? payload.lists : [{ name: "Chung", position: 0 }];
  const createdLists = [];
  for (const list of lists) {
    createdLists.push(
      await prisma.weworkTaskList.create({
        data: { spaceId: space.id, name: list.name, position: list.position },
        select: { id: true, name: true },
      }),
    );
  }
  const byName = new Map(createdLists.map((l) => [l.name, l.id]));
  for (const task of payload.tasks || []) {
    const listId = byName.get(task.list.name) || createdLists[0].id;
    await prisma.weworkTask.create({
      data: {
        spaceId: space.id,
        listId,
        name: task.name,
        description: task.description || "",
        createdById: user.id,
        assignerEmail: actor.email,
        assigneeEmail: actor.email,
        versionToken: randomUUID(),
      },
    });
  }
  return getSpaceDetail(user, space.id);
}

export async function addAttachment(
  user: SessionUser,
  taskId: string,
  file: { name: string; type: string; bytes: Buffer },
) {
  await getTaskDetail(user, taskId);
  if (file.bytes.length > MAX_FILE_BYTES) throw new WeworkError("INVALID_INPUT", "File tối đa 5MB.");
  if (!(ALLOWED_FILE_TYPES as readonly string[]).includes(file.type)) {
    throw new WeworkError("INVALID_INPUT", "Định dạng file không được hỗ trợ.");
  }
  const count = await prisma.weworkAttachment.count({ where: { taskId } });
  if (count >= 10) throw new WeworkError("INVALID_INPUT", "Mỗi công việc tối đa 10 file.");
  let driveFileId: string | null = null;
  let data = file.bytes;
  if (isWeworkDriveConfigured()) {
    try {
      const uploaded = await uploadWeworkFile({
        taskId,
        fileName: file.name.slice(0, 180),
        mimeType: file.type,
        data: file.bytes,
      });
      driveFileId = uploaded.fileId;
      data = Buffer.alloc(0);
    } catch (err) {
      console.error("[wework/drive] upload failed", err instanceof Error ? err.name : "unknown");
    }
  }
  if (!driveFileId && data.length > 1_000_000) {
    throw new WeworkError("INVALID_INPUT", "Không lưu được file lớn khi Drive chưa sẵn sàng.");
  }
  await prisma.weworkAttachment.create({
    data: {
      taskId,
      fileName: file.name.slice(0, 180),
      mimeType: file.type,
      sizeBytes: file.bytes.length,
      driveFileId,
      data: new Uint8Array(data),
    },
  });
  return getTaskDetail(user, taskId);
}

export async function readAttachment(user: SessionUser, attachmentId: string) {
  const row = await prisma.weworkAttachment.findUnique({
    where: { id: attachmentId },
    select: { taskId: true, fileName: true, mimeType: true, driveFileId: true, data: true },
  });
  if (!row) throw new WeworkError("NOT_FOUND", "Không tìm thấy file.");
  await getTaskDetail(user, row.taskId);
  if (row.driveFileId) {
    const file = await downloadWeworkFile(row.driveFileId);
    return { fileName: row.fileName, mimeType: file.mimeType || row.mimeType, data: file.data };
  }
  return { fileName: row.fileName, mimeType: row.mimeType, data: Buffer.from(row.data) };
}
