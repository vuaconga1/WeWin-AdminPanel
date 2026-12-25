import "server-only";
import { canWrite } from "@/lib/page-access";
import { createId } from "@/lib/workspace/id";
import {
  HR_TEAM_OPTIONS,
  isTaskOverdue,
  isoDateOnly,
  normalizeEmail,
  normalizeHrTeams,
  normalizeVi,
  parseIsoDate,
  vnToday,
} from "@/lib/workspace/constants";
import { prisma } from "@/lib/db";
import { isAdminRole, isLeaderRole, type SessionUser } from "@/lib/session";
import type {
  saveProjectSchema,
  saveStaffSchema,
  saveTaskSchema,
  saveTeamSchema,
  updateMyHrProfileSchema,
} from "@/lib/workspace/schemas";
import type { z } from "zod";

export class WorkspaceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type TeamRow = Awaited<ReturnType<typeof loadSnapshot>>["teams"][number];
type ProjectRow = Awaited<ReturnType<typeof loadSnapshot>>["projects"][number];
type TaskRow = Awaited<ReturnType<typeof loadSnapshot>>["tasks"][number];
type StaffRow = Awaited<ReturnType<typeof loadSnapshot>>["people"][number];

async function ensureSetting() {
  return prisma.workspaceSetting.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

function staffDisplayName(row: {
  fullName: string | null;
  username: string;
  email: string;
}): string {
  const email = normalizeEmail(row.email);
  return (row.fullName?.trim() || row.username.trim() || email).slice(0, 120) || email;
}

async function loadSnapshot() {
  // Lean selects only — avoid hydrating unused columns on the board hot path.
  // Indexes: AdminUser(active, fullName), WorkspaceProject(teamId, dueDate),
  // WorkspaceTask(teamId, status, dueDate), completions(taskId, completedAt).
  const [settings, accounts, teams, projects, tasks] = await Promise.all([
    ensureSetting(),
    prisma.adminUser.findMany({
      orderBy: [{ active: "desc" }, { fullName: "asc" }],
      select: {
        id: true,
        email: true,
        username: true,
        fullName: true,
        position: true,
        hrTeams: true,
        active: true,
      },
    }),
    prisma.workspaceTeam.findMany({
      select: {
        id: true,
        name: true,
        leaderEmail: true,
        versionToken: true,
        updatedAt: true,
      },
    }),
    prisma.workspaceProject.findMany({
      select: {
        id: true,
        createdById: true,
        teamId: true,
        name: true,
        bgColor: true,
        notificationTeams: true,
        // description loaded on demand — see getWorkspaceDescription
        startDate: true,
        dueDate: true,
        versionToken: true,
        updatedAt: true,
        members: { select: { email: true } },
      },
    }),
    prisma.workspaceTask.findMany({
      select: {
        id: true,
        createdById: true,
        teamId: true,
        projectId: true,
        parentId: true,
        name: true,
        // description loaded on demand — see getWorkspaceDescription
        status: true,
        dueTime: true,
        notificationTeams: true,
        notificationEmails: true,
        submittedAt: true,
        completionNote: true,
        reviewNote: true,
        reviewedAt: true,
        reviewedByEmail: true,
        approvedAt: true,
        priority: true,
        startDate: true,
        dueDate: true,
        versionToken: true,
        createdAt: true,
        updatedAt: true,
        assignees: { select: { email: true } },
        completions: {
          orderBy: { completedAt: "desc" },
          take: 1,
          select: { completedAt: true },
        },
      },
    }),
  ]);
  const people = accounts.map((row) => ({
    id: row.id,
    email: normalizeEmail(row.email),
    fullName: staffDisplayName(row),
    position: row.position,
    hrTeams: row.hrTeams,
    active: row.active,
  }));
  return { settings, people, teams, projects, tasks };
}

function isWorkspaceAdmin(
  user: SessionUser,
  settings: { workspaceAdminEmails: string[] },
): boolean {
  const email = normalizeEmail(user.email || "");
  if (isAdminRole(user.role)) return true;
  if (email && settings.workspaceAdminEmails.map(normalizeEmail).includes(email)) {
    return true;
  }
  return false;
}

function manages(
  admin: boolean,
  teams: TeamRow[],
  userEmail: string,
  teamId: string,
): boolean {
  if (admin) return true;
  return teams.some(
    (team) => team.id === teamId && normalizeEmail(team.leaderEmail) === userEmail,
  );
}

function staffMap(people: StaffRow[]) {
  return new Map(people.map((p) => [normalizeEmail(p.email), p]));
}

function requireActiveStaff(
  map: Map<string, StaffRow>,
  email: string,
  retained?: string,
): string {
  const key = normalizeEmail(email);
  const person = map.get(key);
  if (!person?.active && key !== retained) {
    throw new WorkspaceError(
      "INVALID_STAFF",
      `Email không thuộc danh sách nhân sự đang làm việc: ${key}`,
    );
  }
  return key;
}

function peopleList(
  map: Map<string, StaffRow>,
  values: string[],
  retained: string[] = [],
): string[] {
  const retainedSet = new Set(retained.map(normalizeEmail));
  return [
    ...new Set(
      values.map((value) =>
        requireActiveStaff(
          map,
          value,
          retainedSet.has(normalizeEmail(value))
            ? normalizeEmail(value)
            : undefined,
        ),
      ),
    ),
  ];
}

// Shared by board filtering and validation of references on a new task.
function visibleRecords(user: SessionUser, snap: Awaited<ReturnType<typeof loadSnapshot>>) {
  const email = normalizeEmail(user.email || "");
  const admin = isWorkspaceAdmin(user, snap.settings);
  const canManage = (record: TaskRow | ProjectRow) =>
    record.createdById === user.id || manages(admin, snap.teams, email, record.teamId);
  const canEditTask = (record: TaskRow) =>
    manages(admin, snap.teams, email, record.teamId) || isLeaderRole(user.role);
  const visibleTasks = snap.tasks.filter(task =>
    canManage(task) || isLeaderRole(user.role) || task.notificationEmails.includes(email) || task.assignees.some(a => normalizeEmail(a.email) === email));
  const projectIds = new Set(visibleTasks.map(task => task.projectId));
  const projects = snap.projects.filter(project =>
    canManage(project) || project.members.some(m => normalizeEmail(m.email) === email) || projectIds.has(project.id));
  return { visibleTasks, projects, canManage, canEditTask };
}

const DEFAULT_TEAM = "Chung";

export type WorkspaceBoard = {
  creation: { teams: string[]; people: { name: string; email: string }[] };
  user: { email: string; name: string; admin: boolean };
  people: Array<{
    id: string;
    name: string;
    email: string;
    position: string;
    hrTeams: string[];
    active: boolean;
  }>;
  teams: Array<{
    id: string;
    name: string;
    leader: string;
    updated: string;
    canEdit: boolean;
  }>;
  projects: Array<{
    id: string;
    name: string;
    description: string;
    bgColor: string;
    teamId: string;
    notificationTeams: string[];
    people: string[];
    start: string;
    due: string;
    updated: string;
    canEdit: boolean;
  }>;
  tasks: Array<{
    id: string;
    name: string;
    description: string;
    teamId: string;
    projectId: string;
    parentId: string;
    status: "todo" | "doing" | "blocked" | "done";
    priority: "normal" | "high" | "urgent";
    assignees: string[];
    start: string;
    due: string;
    updated: string;
    canEdit: boolean;
    parentName: string;
    completedAt: string;
    dueTime: string;
    notificationTeams: string[];
    submittedAt: string;
    completionNote: string;
    reviewNote: string;
    reviewedAt: string;
    reviewedByEmail: string;
    approvedAt: string;
    createdAt: string;
    overdue: boolean;
    notified: boolean;
  }>;
  today: string;
  schedule: string;
};

function buildBoard(
  user: SessionUser,
  snap: Awaited<ReturnType<typeof loadSnapshot>>,
): WorkspaceBoard {
  const userEmail = normalizeEmail(user.email || "");
  if (!userEmail) {
    throw new WorkspaceError(
      "EMAIL_REQUIRED",
      "Tài khoản cần có email để dùng Workspace.",
    );
  }
  const admin = isWorkspaceAdmin(user, snap.settings);
  const peopleByEmail = staffMap(snap.people);
  if (!admin && !peopleByEmail.get(userEmail)?.active) {
    throw new WorkspaceError(
      "STAFF_REQUIRED",
      "Tài khoản chưa có trong danh mục nhân sự đang làm việc.",
    );
  }

  const { visibleTasks, projects, canManage, canEditTask } = visibleRecords(user, snap);
  const canCreate = canWrite(user, "workspace.projects", "create") || canWrite(user, "workspace.tasks", "create");

  const teams = snap.teams.filter(
    (team) =>
      manages(admin, snap.teams, userEmail, team.id) ||
      visibleTasks.some((task) => task.teamId === team.id) ||
      projects.some((project) => project.teamId === team.id),
  );

  const related = new Set<string>([
    userEmail,
    ...teams.map((t) => normalizeEmail(t.leaderEmail)),
    ...projects.flatMap((p) => p.members.map((m) => normalizeEmail(m.email))),
    ...visibleTasks.flatMap((t) =>
      t.assignees.map((a) => normalizeEmail(a.email)),
    ),
  ]);

  const managesTeam =
    admin || teams.some((t) => normalizeEmail(t.leaderEmail) === userEmail);

  const parentName = (parentId: string | null) => {
    if (!parentId) return "";
    return snap.tasks.find((t) => t.id === parentId)?.name || "";
  };

  // The picker only needs names and emails. Keep the board and HR profiles scoped.
  const creation = {
    teams: canCreate ? (snap.teams.length ? snap.teams.map(t => t.name) : [DEFAULT_TEAM]) : [],
    people: canCreate && !managesTeam
      ? snap.people.filter(p => p.active && !related.has(normalizeEmail(p.email)))
        .map(p => ({ name: p.fullName, email: normalizeEmail(p.email) }))
      : [],
  };
  return {
    creation,
    user: {
      email: userEmail,
      name: peopleByEmail.get(userEmail)?.fullName || user.fullName || user.username,
      admin,
    },
    people: snap.people
      .filter((person) => managesTeam || related.has(normalizeEmail(person.email)))
      .map((person) => ({
        id: person.id,
        name: person.fullName,
        email: normalizeEmail(person.email),
        position: person.position,
        hrTeams: normalizeHrTeams(person.hrTeams),
        active: person.active,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "vi")),
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      leader: normalizeEmail(team.leaderEmail),
      updated: team.versionToken,
      canEdit: manages(admin, snap.teams, userEmail, team.id),
    })),
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      description: "",
      bgColor: project.bgColor || "",
      teamId: project.teamId,
      notificationTeams: project.notificationTeams,
      people: project.members.map((m) => normalizeEmail(m.email)),
      start: isoDateOnly(project.startDate),
      due: isoDateOnly(project.dueDate),
      updated: project.versionToken,
      canEdit: canManage(project),
    })),
    tasks: visibleTasks.map((task) => ({
      id: task.id,
      name: task.name,
      description: "",
      teamId: task.teamId,
      projectId: task.projectId || "",
      parentId: task.parentId || "",
      status: task.status,
      dueTime: task.dueTime || "",
      notificationTeams: task.notificationTeams,
      submittedAt: task.submittedAt?.toISOString() || "",
      completionNote: task.completionNote || "",
      reviewNote: task.reviewNote || "",
      reviewedAt: task.reviewedAt?.toISOString() || "",
      reviewedByEmail: task.reviewedByEmail || "",
      approvedAt: task.approvedAt?.toISOString() || "",
      createdAt: task.createdAt?.toISOString() || "",
      overdue: isTaskOverdue({
        status: task.status,
        due: isoDateOnly(task.dueDate),
        dueTime: task.dueTime,
        submittedAt: task.submittedAt,
      }),
      notified: task.notificationEmails.includes(userEmail),
      priority: task.priority,
      assignees: task.assignees.map((a) => normalizeEmail(a.email)),
      start: isoDateOnly(task.startDate),
      due: isoDateOnly(task.dueDate),
      updated: task.versionToken,
      canEdit: canEditTask(task),
      parentName: parentName(task.parentId),
      completedAt:
        task.submittedAt
          ? task.submittedAt.toISOString()
          : task.status === "done" && task.completions[0]
            ? task.completions[0].completedAt.toISOString()
            : task.approvedAt?.toISOString() || "",
    })),
    today: vnToday(),
    schedule: [
      String(snap.settings.reportHour).padStart(2, "0"),
      String(snap.settings.reportMinute).padStart(2, "0"),
    ].join(":"),
  };
}

export async function getWorkspaceBoard(
  user: SessionUser,
): Promise<WorkspaceBoard> {
  const snap = await loadSnapshot();
  return buildBoard(user, snap);
}

/**
 * Load a single project/task description for editor or detail dialog.
 * Board snapshots omit Text description to keep soft-nav payloads lean.
 */
export async function getWorkspaceDescription(
  user: SessionUser,
  kind: "tasks" | "projects",
  id: string,
): Promise<{ id: string; description: string }> {
  const settings = await ensureSetting();
  const userEmail = normalizeEmail(user.email || "");
  if (!userEmail) {
    throw new WorkspaceError(
      "EMAIL_REQUIRED",
      "Tài khoản cần có email để dùng Workspace.",
    );
  }
  const admin = isWorkspaceAdmin(user, settings);
  const teams = await prisma.workspaceTeam.findMany({
    select: {
      id: true,
      name: true,
      leaderEmail: true,
      versionToken: true,
      updatedAt: true,
    },
  });

  if (kind === "tasks") {
    const task = await prisma.workspaceTask.findUnique({
      where: { id },
      select: {
        id: true,
        description: true,
        createdById: true,
        notificationEmails: true,
        teamId: true,
        assignees: { select: { email: true } },
      },
    });
    if (!task) {
      throw new WorkspaceError("NOT_FOUND", "Không tìm thấy công việc.");
    }
    const allowed =
      task.createdById === user.id || manages(admin, teams, userEmail, task.teamId) ||
      task.notificationEmails.includes(userEmail) ||
      task.assignees.some((a) => normalizeEmail(a.email) === userEmail);
    if (!allowed) {
      throw new WorkspaceError("FORBIDDEN", "Không có quyền xem công việc này.");
    }
    return { id: task.id, description: task.description || "" };
  }

  const project = await prisma.workspaceProject.findUnique({
    where: { id },
    select: {
      id: true,
      description: true,
      createdById: true,
      teamId: true,
      members: { select: { email: true } },
    },
  });
  if (!project) {
    throw new WorkspaceError("NOT_FOUND", "Không tìm thấy dự án.");
  }
  const allowed =
    project.createdById === user.id || manages(admin, teams, userEmail, project.teamId) ||
    project.members.some((m) => normalizeEmail(m.email) === userEmail);
  if (!allowed) {
    // Same visibility as board: also allow if user has a task on this project.
    const relatedTask = await prisma.workspaceTask.findFirst({
      where: {
        projectId: project.id,
        OR: [
          { createdById: user.id },
          { assignees: { some: { email: userEmail } } },
          {
            team: {
              leaderEmail: userEmail,
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!relatedTask && !admin) {
      throw new WorkspaceError("FORBIDDEN", "Không có quyền xem dự án này.");
    }
  }
  return { id: project.id, description: project.description || "" };
}

async function assertFresh(
  currentToken: string,
  incoming: string | undefined,
  exists: boolean,
) {
  if (!exists) return;
  if (!incoming || incoming !== currentToken) {
    throw new WorkspaceError(
      "STALE_VERSION",
      "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.",
    );
  }
}

/**
 * Task "Phòng ban / Team" is driven by Team HR names. Resolve to a WorkspaceTeam
 * by name; workspace admins auto-create the team (leader = actor) when a Team HR
 * name has no matching WorkspaceTeam yet.
 */
async function resolveTaskTeamId(
  teams: TeamRow[],
  record: { teamId?: string; teamName?: string },
  canCreateTeam: boolean,
  actorEmail: string,
  version: string,
): Promise<string> {
  const name = (record.teamName || "").trim();
  if (!name) {
    const id = (record.teamId || "").trim();
    if (!id || !teams.some((t) => t.id === id)) {
      throw new WorkspaceError("INVALID_TEAM", "Phòng ban / team không hợp lệ.");
    }
    return id;
  }
  const key = normalizeVi(name);
  const existing = teams.find((t) => normalizeVi(t.name) === key);
  if (existing) return existing.id;

  if (name === DEFAULT_TEAM) {
    // An empty workspace still needs a team FK. No creator becomes its manager.
    const fallback = await prisma.workspaceTeam.upsert({
      where: { id: "workspace-default" },
      create: { id: "workspace-default", name: DEFAULT_TEAM, leaderEmail: "", versionToken: version },
      update: {},
      select: { id: true, name: true, leaderEmail: true, versionToken: true, updatedAt: true },
    });
    teams.push(fallback);
    return fallback.id;
  }

  const hrName = HR_TEAM_OPTIONS.find((opt) => normalizeVi(opt) === key);
  if (!hrName) {
    throw new WorkspaceError("INVALID_TEAM", "Phòng ban / team không hợp lệ.");
  }
  if (!canCreateTeam || !actorEmail) {
    throw new WorkspaceError(
      "FORBIDDEN",
      `Team "${hrName}" chưa được cấu hình. Liên hệ quản trị viên.`,
    );
  }
  const created = await prisma.workspaceTeam.create({
    data: {
      id: createId(),
      name: hrName,
      leaderEmail: actorEmail,
      versionToken: version,
    },
    select: {
      id: true,
      name: true,
      leaderEmail: true,
      versionToken: true,
      updatedAt: true,
    },
  });
  teams.push(created);
  return created.id;
}

export async function saveWorkspaceRecord(
  user: SessionUser,
  kind: "teams" | "projects" | "tasks",
  input:
    | z.infer<typeof saveTeamSchema>
    | z.infer<typeof saveProjectSchema>
    | z.infer<typeof saveTaskSchema>,
): Promise<WorkspaceBoard> {
  if (!canWrite(user, "workspace." + kind, input.id ? "update" : "create")) {
    throw new WorkspaceError("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
  }
  const snap = await loadSnapshot();
  const boardUserEmail = normalizeEmail(user.email || "");
  const admin = isWorkspaceAdmin(user, snap.settings);
  const people = staffMap(snap.people);
  if (!boardUserEmail || (!admin && !people.get(boardUserEmail)?.active)) {
    throw new WorkspaceError("FORBIDDEN", "Tài khoản cần có hồ sơ nhân sự đang hoạt động.");
  }
  const canManageTeam = (teamId: string) => manages(admin, snap.teams, boardUserEmail, teamId);
  const version = createId();

  if (kind === "teams") {
    const record = input as z.infer<typeof saveTeamSchema>;
    if (!admin) {
      throw new WorkspaceError("FORBIDDEN", "Chỉ quản trị viên được cấu hình team.");
    }
    const previous = record.id
      ? snap.teams.find((t) => t.id === record.id)
      : undefined;
    if (record.id && !previous) {
      throw new WorkspaceError("NOT_FOUND", "Không tìm thấy bản ghi.");
    }
    if (previous) await assertFresh(previous.versionToken, record.updated, true);
    const name = record.name.trim();
    if (
      snap.teams.some(
        (team) =>
          team.id !== previous?.id &&
          normalizeVi(team.name) === normalizeVi(name),
      )
    ) {
      throw new WorkspaceError("DUPLICATE_NAME", "Tên team đã tồn tại.");
    }
    const leader = requireActiveStaff(
      people,
      record.leader,
      previous ? normalizeEmail(previous.leaderEmail) : undefined,
    );
    if (previous) {
      await prisma.workspaceTeam.update({
        where: { id: previous.id },
        data: { name, leaderEmail: leader, versionToken: version },
      });
    } else {
      await prisma.workspaceTeam.create({
        data: {
          id: createId(),
          name,
          leaderEmail: leader,
          versionToken: version,
        },
      });
    }
  }

  if (kind === "projects") {
    const rawRecord = input as z.infer<typeof saveProjectSchema>;
    const previous = rawRecord.id
      ? snap.projects.find((p) => p.id === rawRecord.id)
      : undefined;
    if (rawRecord.id && !previous) {
      throw new WorkspaceError("NOT_FOUND", "Không tìm thấy bản ghi.");
    }
    if (previous) {
      if (previous.createdById !== user.id && !canManageTeam(previous.teamId)) {
        throw new WorkspaceError("FORBIDDEN", "Bạn không có quyền sửa bản ghi này.");
      }
      await assertFresh(previous.versionToken, rawRecord.updated, true);
    }
    const record = {
      ...rawRecord,
      teamId: await resolveTaskTeamId(
        snap.teams,
        rawRecord,
        admin && canWrite(user, "workspace.teams", "create"),
        boardUserEmail,
        version,
      ),
    };
    if (previous && previous.teamId !== record.teamId && !canManageTeam(record.teamId)) {
      throw new WorkspaceError(
        "FORBIDDEN",
        "Bạn không có quyền quản lý dự án ở team này.",
      );
    }
    if (
      previous &&
      record.teamId !== previous.teamId &&
      snap.tasks.some((task) => task.projectId === previous.id)
    ) {
      throw new WorkspaceError(
        "TEAM_LOCKED",
        "Dự án đã có công việc. Hãy giữ team hiện tại.",
      );
    }
    const memberEmails = peopleList(
      people,
      record.people,
      previous?.members.map((m) => m.email) || [],
    );
    if (previous) {
      await prisma.$transaction([
        prisma.workspaceProject.update({
          where: { id: previous.id },
          data: {
            name: record.name,
            description: record.description || "",
            bgColor: record.bgColor || null,
            teamId: record.teamId,
            notificationTeams: record.notificationTeams,
            startDate: parseIsoDate(record.start),
            dueDate: parseIsoDate(record.due),
            versionToken: version,
          },
        }),
        prisma.workspaceProjectMember.deleteMany({
          where: { projectId: previous.id },
        }),
        prisma.workspaceProjectMember.createMany({
          data: memberEmails.map((email) => ({
            projectId: previous.id,
            email,
          })),
        }),
      ]);
    } else {
      const id = createId();
      await prisma.workspaceProject.create({
        data: {
          id,
          createdById: user.id,
          name: record.name,
          description: record.description || "",
          bgColor: record.bgColor || null,
          teamId: record.teamId,
          notificationTeams: record.notificationTeams,
          startDate: parseIsoDate(record.start),
          dueDate: parseIsoDate(record.due),
          versionToken: version,
          members: {
            create: memberEmails.map((email) => ({ email })),
          },
        },
      });
    }
  }

  if (kind === "tasks") {
    const rawRecord = input as z.infer<typeof saveTaskSchema>;
    const previous = rawRecord.id
      ? snap.tasks.find((t) => t.id === rawRecord.id)
      : undefined;
    if (rawRecord.id && !previous) {
      throw new WorkspaceError("NOT_FOUND", "Không tìm thấy bản ghi.");
    }
    if (previous) {
      if (!canManageTeam(previous.teamId) && !isLeaderRole(user.role)) {
        throw new WorkspaceError("FORBIDDEN", "Chỉ admin và leader mới được chỉnh sửa công việc.");
      }
      await assertFresh(previous.versionToken, rawRecord.updated, true);
    }
    const canCreateTeam = admin && canWrite(user, "workspace.teams", "create");
    const matchedNotifyTeam = rawRecord.notificationTeams.find((hrTeam) =>
      snap.teams.some((t) => normalizeVi(t.name) === normalizeVi(hrTeam)),
    );
    const autoTeamName =
      rawRecord.teamName ||
      (!(rawRecord.teamId || previous?.teamId || rawRecord.projectId || rawRecord.parentId)
        ? matchedNotifyTeam || (canCreateTeam ? rawRecord.notificationTeams[0] : "") || DEFAULT_TEAM
        : "");
    const resolvedTeamId = await resolveTaskTeamId(
      snap.teams,
      {
        ...rawRecord,
        teamId:
          rawRecord.teamId ||
          previous?.teamId ||
          snap.projects.find((p) => p.id === rawRecord.projectId)?.teamId ||
          snap.tasks.find((t) => t.id === rawRecord.parentId)?.teamId,
        teamName: autoTeamName,
      },
      canCreateTeam,
      boardUserEmail,
      version,
    );
    const record = { ...rawRecord, teamId: resolvedTeamId };
    if (previous && previous.teamId !== record.teamId && !canManageTeam(record.teamId) && !isLeaderRole(user.role)) {
      throw new WorkspaceError(
        "FORBIDDEN",
        "Bạn không có quyền giao việc ở team này.",
      );
    }
    const projectId = record.projectId || null;
    const parentId = record.parentId || null;
    const { projects, visibleTasks } = visibleRecords(user, snap);
    const project = projectId ? projects.find(p => p.id === projectId) : null;
    const parent = parentId ? visibleTasks.find(t => t.id === parentId) : null;
    if (projectId && project?.teamId !== record.teamId) {
      throw new WorkspaceError(
        "INVALID_PROJECT",
        "Dự án phải thuộc team của công việc.",
      );
    }
    if (
      parentId &&
      (!parent ||
        parent.parentId ||
        parent.id === previous?.id ||
        parent.teamId !== record.teamId ||
        (parent.projectId || "") !== (projectId || ""))
    ) {
      throw new WorkspaceError(
        "INVALID_PARENT",
        "Công việc cha phải cùng team, cùng dự án và ở cấp chính.",
      );
    }
    if (
      previous &&
      snap.tasks.some((task) => task.parentId === previous.id) &&
      ((parentId || "") !== (previous.parentId || "") ||
        (projectId || "") !== (previous.projectId || "") ||
        record.teamId !== previous.teamId)
    ) {
      throw new WorkspaceError(
        "CHILDREN_LOCKED",
        "Công việc đang có việc con nên cần giữ cấp, team và dự án.",
      );
    }
    const assignees = peopleList(
      people,
      record.assignees,
      previous?.assignees.map((a) => a.email) || [],
    );
    const notificationEmails = snap.people.filter(p => p.active && p.hrTeams.some(t => record.notificationTeams.includes(t as typeof HR_TEAM_OPTIONS[number]))).map(p => normalizeEmail(p.email));
    const taskId = previous?.id ?? createId();
    const oldEmails = new Set(previous?.assignees.map(a => normalizeEmail(a.email)));
    const added = assignees.filter(email => !oldEmails.has(email));
    const recipients = [...new Set([...assignees, ...notificationEmails])];
    const oldRecipients = new Set([...oldEmails, ...(previous?.notificationEmails || [])]);
    const newRecipients = recipients.filter(email => !oldRecipients.has(email));
    const nextStatus = (() => {
      if (!previous) {
        return record.status === "doing" || record.status === "blocked" ? record.status : "todo";
      }
      if (
        record.status &&
        record.status !== "done" &&
        previous.status !== "done" &&
        !previous.submittedAt
      ) {
        return record.status;
      }
      return previous.status;
    })();
    const taskData = {
      name: record.name,
      description: record.description || "",
      teamId: record.teamId,
      projectId,
      parentId,
      status: nextStatus,
      dueTime: record.dueTime || null,
      notificationTeams: record.notificationTeams,
      notificationEmails,
      priority: record.priority,
      startDate: parseIsoDate(record.start),
      dueDate: parseIsoDate(record.due),
      versionToken: version,
    };
    await prisma.$transaction(async tx => {
      if (previous) {
        // Check again at write time so concurrent edits cannot duplicate a notification.
        const result = await tx.workspaceTask.updateMany({
          where: { id: taskId, versionToken: previous.versionToken },
          data: taskData,
        });
        if (!result.count) {
          throw new WorkspaceError("STALE_VERSION", "Dữ liệu vừa thay đổi. Tải lại trước khi lưu.");
        }
        await tx.workspaceTaskAssignee.deleteMany({
          where: { taskId, email: { notIn: assignees, mode: "insensitive" } },
        });
      } else {
        await tx.workspaceTask.create({ data: { id: taskId, createdById: user.id, ...taskData }, select: { id: true } });
      }
      if (added.length) {
        await tx.workspaceTaskAssignee.createMany({
          data: added.map(email => ({ taskId, email })),
        });
      }
      await tx.workspaceAssignmentMail.deleteMany({
        where: { taskId, kind: "assignment", email: { notIn: recipients } },
      });
      if (newRecipients.length) {
        const accounts = await tx.adminUser.findMany({
          where: { email: { in: newRecipients } },
          select: { email: true },
          take: newRecipients.length,
        });
        if (accounts.length) {
          await tx.workspaceAssignmentMail.deleteMany({
            where: { taskId, email: { in: accounts.map((a) => a.email) } },
          });
          await tx.workspaceAssignmentMail.createMany({
            data: accounts.map(({ email }) => ({
              taskId,
              email,
              taskName: record.name,
              due: record.due,
              actor: user.fullName || user.username,
              kind: "assignment",
              note: "",
            })),
          });
        }
      }

    });
  }

  return getWorkspaceBoard(user);
}

export type TaskStatusAction = "set_status" | "submit" | "approve" | "return";

async function queueTaskFeedbackMail(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  params: {
    taskId: string;
    emails: string[];
    taskName: string;
    due: string;
    actor: string;
    kind: "returned" | "approved";
    note?: string;
  },
) {
  const unique = [...new Set(params.emails.map(normalizeEmail).filter(Boolean))];
  if (!unique.length) return;
  const accounts = await tx.adminUser.findMany({
    where: { email: { in: unique } },
    select: { email: true },
    take: unique.length,
  });
  if (!accounts.length) return;
  await tx.workspaceAssignmentMail.deleteMany({
    where: { taskId: params.taskId, email: { in: accounts.map((a) => a.email) } },
  });
  await tx.workspaceAssignmentMail.createMany({
    data: accounts.map(({ email }) => ({
      taskId: params.taskId,
      email,
      taskName: params.taskName,
      due: params.due,
      actor: params.actor,
      kind: params.kind,
      note: (params.note || "").slice(0, 2000),
    })),
  });
}

export async function updateWorkspaceTaskStatus(
  user: SessionUser,
  taskId: string,
  status: "todo" | "doing" | "blocked" | "done",
  updated: string,
  options?: { action?: TaskStatusAction; note?: string },
): Promise<WorkspaceBoard> {
  const snap = await loadSnapshot();
  const userEmail = normalizeEmail(user.email || "");
  const admin = isWorkspaceAdmin(user, snap.settings);
  const task = snap.tasks.find((t) => t.id === taskId);
  if (!task) throw new WorkspaceError("NOT_FOUND", "Không tìm thấy công việc.");
  const canEdit = manages(admin, snap.teams, userEmail, task.teamId) || isLeaderRole(user.role);
  const isAssignee = task.assignees.some(
    (a) => normalizeEmail(a.email) === userEmail,
  );
  if (!(canEdit && canWrite(user, "workspace.tasks", "update")) &&
      !(isAssignee && canWrite(user, "workspace.my-tasks", "update"))) {
    throw new WorkspaceError(
      "FORBIDDEN",
      "Bạn không có quyền cập nhật công việc này.",
    );
  }
  await assertFresh(task.versionToken, updated, true);

  const note = (options?.note || "").trim().slice(0, 2000);
  const action: TaskStatusAction =
    options?.action ??
    (status === "done"
      ? task.submittedAt
        ? "approve"
        : "submit"
      : "set_status");

  const team = snap.teams.find(t => t.id === task.teamId)!;
  const dueStr = isoDateOnly(task.dueDate);
  const actorName = user.fullName || user.username || userEmail;
  const assigneeEmails = task.assignees.map((a) => normalizeEmail(a.email));

  if (action === "submit") {
    if (task.status === "done") return buildBoard(user, snap);
    if (task.submittedAt) {
      throw new WorkspaceError("FORBIDDEN", "Công việc đang chờ admin xác nhận.");
    }
    if (!isAssignee) {
      throw new WorkspaceError("FORBIDDEN", "Chỉ người được giao việc được báo hoàn thành.");
    }
    const now = new Date();
    await prisma.$transaction(async tx => {
      const result = await tx.workspaceTask.updateMany({
        where: { id: task.id, versionToken: task.versionToken },
        data: {
          versionToken: createId(),
          submittedAt: now,
          completionNote: note,
          reviewNote: "",
        },
      });
      if (!result.count) throw new WorkspaceError("STALE_VERSION", "Dữ liệu vừa thay đổi. Vui lòng tải lại.");
      await tx.workspaceTaskCompletion.create({
        data: {
          taskId: task.id,
          completedAt: now,
          leaderEmail: team.leaderEmail,
          teamId: team.id,
          teamName: team.name,
          projectName: snap.projects.find(p => p.id === task.projectId)?.name || "",
          taskName: task.name,
          assignees: task.assignees.map(a => a.email),
          dueDate: task.dueDate,
          actorEmail: userEmail,
        },
      });
    });
    return getWorkspaceBoard(user);
  }

  if (action === "approve") {
    if (task.status === "done") return buildBoard(user, snap);
    if (!task.submittedAt) {
      throw new WorkspaceError("NOT_SUBMITTED", "Công việc chưa được nhân sự báo hoàn thành.");
    }
    if (!admin) {
      throw new WorkspaceError("FORBIDDEN", "Công việc đang chờ admin xác nhận.");
    }
    const now = new Date();
    await prisma.$transaction(async tx => {
      const result = await tx.workspaceTask.updateMany({
        where: { id: task.id, versionToken: task.versionToken },
        data: {
          versionToken: createId(),
          status: "done",
          approvedAt: now,
          reviewedAt: now,
          reviewedByEmail: userEmail,
          ...(note ? { reviewNote: note } : {}),
        },
      });
      if (!result.count) throw new WorkspaceError("STALE_VERSION", "Dữ liệu vừa thay đổi. Vui lòng tải lại.");
      await queueTaskFeedbackMail(tx, {
        taskId: task.id,
        emails: assigneeEmails,
        taskName: task.name,
        due: dueStr,
        actor: actorName,
        kind: "approved",
        note,
      });
    });
    return getWorkspaceBoard(user);
  }

  if (action === "return") {
    if (!admin) {
      throw new WorkspaceError("FORBIDDEN", "Chỉ quản trị viên mới được yêu cầu làm lại.");
    }
    if (!task.submittedAt && task.status !== "done") {
      throw new WorkspaceError("INVALID_INPUT", "Chỉ trả lại được công việc đang chờ duyệt hoặc đã hoàn thành.");
    }
    if (!note) {
      throw new WorkspaceError("NOTE_REQUIRED", "Vui lòng nhập lý do yêu cầu chỉnh sửa.");
    }
    const targetStatus = status === "blocked" ? "blocked" : status === "todo" ? "todo" : "doing";
    const now = new Date();
    await prisma.$transaction(async tx => {
      const result = await tx.workspaceTask.updateMany({
        where: { id: task.id, versionToken: task.versionToken },
        data: {
          versionToken: createId(),
          status: targetStatus,
          submittedAt: null,
          approvedAt: null,
          reviewedAt: now,
          reviewedByEmail: userEmail,
          reviewNote: note,
        },
      });
      if (!result.count) throw new WorkspaceError("STALE_VERSION", "Dữ liệu vừa thay đổi. Vui lòng tải lại.");
      await queueTaskFeedbackMail(tx, {
        taskId: task.id,
        emails: assigneeEmails,
        taskName: task.name,
        due: dueStr,
        actor: actorName,
        kind: "returned",
        note,
      });
    });
    return getWorkspaceBoard(user);
  }

  // set_status: operational transition among todo | doing | blocked (admin/leader only).
  if (status === "done") {
    throw new WorkspaceError("INVALID_INPUT", "Vui lòng dùng thao tác Báo hoàn thành hoặc Admin xác nhận.");
  }
  if (!canEdit || !canWrite(user, "workspace.tasks", "update")) {
    throw new WorkspaceError("FORBIDDEN", "Chỉ admin và leader mới được chỉnh sửa trạng thái công việc.");
  }
  if (task.status === "done" && !admin) {
    throw new WorkspaceError("FORBIDDEN", "Chỉ quản trị viên mới được mở lại công việc đã hoàn thành.");
  }
  if (task.submittedAt && task.status !== "done" && !admin) {
    throw new WorkspaceError("FORBIDDEN", "Công việc đang chờ admin xác nhận.");
  }
  if (task.status === status && !task.submittedAt) return buildBoard(user, snap);
  const reopen = task.status === "done" || Boolean(task.submittedAt);
  await prisma.$transaction(async tx => {
    const result = await tx.workspaceTask.updateMany({
      where: { id: task.id, versionToken: task.versionToken },
      data: {
        versionToken: createId(),
        status,
        ...(reopen
          ? {
              submittedAt: null,
              approvedAt: null,
              reviewedAt: new Date(),
              reviewedByEmail: userEmail,
              ...(note ? { reviewNote: note } : {}),
            }
          : {}),
      },
    });
    if (!result.count) throw new WorkspaceError("STALE_VERSION", "Dữ liệu vừa thay đổi. Vui lòng tải lại.");
  });

  return getWorkspaceBoard(user);
}

export async function saveHrStaff(
  user: SessionUser,
  input: z.infer<typeof saveStaffSchema>,
): Promise<WorkspaceBoard> {
  const settings = await ensureSetting();
  if (!isWorkspaceAdmin(user, settings)) {
    throw new WorkspaceError(
      "FORBIDDEN",
      "Chỉ quản trị viên được quản lý danh mục nhân sự.",
    );
  }
  if (!canWrite(user, "workspace.teams", "update")) {
    throw new WorkspaceError(
      "FORBIDDEN",
      "Tạo nhân sự mới cần tạo tài khoản tại trang Quản lý tài khoản.",
    );
  }
  const email = normalizeEmail(input.email);
  const hrTeams = normalizeHrTeams(input.hrTeams);
  const target = input.id
    ? await prisma.adminUser.findUnique({ where: { id: input.id }, select: { id: true } })
    : await prisma.adminUser.findUnique({ where: { email }, select: { id: true } });
  if (!target) {
    throw new WorkspaceError(
      "NOT_FOUND",
      "Không tìm thấy tài khoản. Vui lòng tạo tài khoản mới tại trang Quản lý tài khoản.",
    );
  }
  // Keep email, username, role, campus and passwordHash managed solely by /admin/accounts.
  await prisma.adminUser.update({
    where: { id: target.id },
    data: {
      fullName: input.fullName,
      position: input.position || "",
      hrTeams,
      active: input.active,
    },
    select: { id: true },
  });
  return getWorkspaceBoard(user);
}

/** Admin-only. Refuses when the team still owns projects/tasks (FK cascade would erase them). */
export async function deleteWorkspaceTeam(
  user: SessionUser,
  input: { id: string },
): Promise<WorkspaceBoard> {
  const settings = await ensureSetting();
  if (!isWorkspaceAdmin(user, settings)) {
    throw new WorkspaceError("FORBIDDEN", "Chỉ quản trị viên được xoá team.");
  }
  const id = String(input.id || "").trim();
  if (!id) throw new WorkspaceError("INVALID_INPUT", "Thiếu mã team.");

  const team = await prisma.workspaceTeam.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!team) throw new WorkspaceError("NOT_FOUND", "Không tìm thấy team.");

  const [projects, tasks] = await Promise.all([
    prisma.workspaceProject.count({ where: { teamId: id } }),
    prisma.workspaceTask.count({ where: { teamId: id } }),
  ]);
  if (projects > 0 || tasks > 0) {
    throw new WorkspaceError(
      "TEAM_NOT_EMPTY",
      `Team đang có ${projects} dự án và ${tasks} công việc. Hãy xoá hoặc chuyển chúng sang team khác trước.`,
    );
  }

  await prisma.workspaceTeam.delete({ where: { id } });
  return getWorkspaceBoard(user);
}

export async function deleteHrStaff(
  user: SessionUser,
  input: { id: string },
): Promise<WorkspaceBoard> {
  const settings = await ensureSetting();
  if (!isWorkspaceAdmin(user, settings)) {
    throw new WorkspaceError(
      "FORBIDDEN",
      "Chỉ quản trị viên được ngừng hoạt động nhân sự.",
    );
  }
  const id = String(input.id || "").trim();
  if (!id) {
    throw new WorkspaceError("INVALID_INPUT", "Thiếu mã nhân sự.");
  }

  const row = await prisma.adminUser.findUnique({
    where: { id },
    select: { id: true, email: true },
  });
  if (!row) {
    throw new WorkspaceError("NOT_FOUND", "Không tìm thấy tài khoản nhân sự.");
  }

  const actorEmail = normalizeEmail(user.email || "");
  if (row.id === user.id || (actorEmail && normalizeEmail(row.email) === actorEmail)) {
    throw new WorkspaceError(
      "FORBIDDEN",
      "Không thể ngừng hoạt động chính tài khoản đang đăng nhập.",
    );
  }

  // Deactivate from Workspace HR directory only; account deletion lives on /admin/accounts.
  await prisma.adminUser.update({
    where: { id: row.id },
    data: { active: false },
    select: { id: true },
  });
  return getWorkspaceBoard(user);
}

export type MyAssignedTask = {
  id: string;
  name: string;
  status: "todo" | "doing" | "blocked" | "done";
  priority: "normal" | "high" | "urgent";
  due: string;
  dueTime: string;
  submittedAt: string;
  reviewNote: string;
  updated: string;
  teamName: string;
  projectName: string;
  overdue: boolean;
  canComplete: boolean;
};

export type MyTasksPayload = {
  today: string;
  openCount: number;
  overdueCount: number;
  items: MyAssignedTask[];
};

/** Lean list of open tasks assigned to the current user (notifications / my-tasks). */
export async function listMyOpenAssignedTasks(
  user: SessionUser,
): Promise<MyTasksPayload> {
  const email = normalizeEmail(user.email || "");
  if (!email) {
    throw new WorkspaceError(
      "EMAIL_REQUIRED",
      "Tài khoản cần có email để xem công việc được giao.",
    );
  }

  const today = vnToday();
  const rows = await prisma.workspaceTask.findMany({
    where: {
      status: { not: "done" },
      OR: [{ assignees: { some: { email } } }, { notificationEmails: { has: email } }],
    },
    orderBy: [{ dueDate: "asc" }, { name: "asc" }],
    take: 50,
    select: {
      id: true,
      name: true,
      status: true,
      priority: true,
      dueDate: true,
      startDate: true,
      dueTime: true,
      submittedAt: true,
      reviewNote: true,
      assignees: { where: { email }, select: { email: true } },
      versionToken: true,
      team: { select: { name: true } },
      project: { select: { name: true } },
    },
  });

  const items: MyAssignedTask[] = rows.map((row) => {
    const due = isoDateOnly(row.dueDate);
    return {
      id: row.id,
      canComplete: row.assignees.length > 0,
      name: row.name,
      status: row.status,
      priority: row.priority,
      due,
      dueTime: row.dueTime || "",
      submittedAt: row.submittedAt?.toISOString() || "",
      reviewNote: row.reviewNote || "",
      updated: row.versionToken,
      teamName: row.team.name,
      projectName: row.project?.name || "",
      overdue: isTaskOverdue({
        status: row.status,
        due,
        dueTime: row.dueTime,
        submittedAt: row.submittedAt,
      }),
    };
  });

  return {
    today,
    openCount: items.length,
    overdueCount: items.filter((t) => t.overdue).length,
    items,
  };
}

/** Staff/self can update own HR profile on AdminUser (name, position, hrTeams). */
export async function updateMyHrProfile(
  user: SessionUser,
  input: z.infer<typeof updateMyHrProfileSchema>,
): Promise<WorkspaceBoard> {
  const email = normalizeEmail(user.email || "");
  if (!email) {
    throw new WorkspaceError(
      "EMAIL_REQUIRED",
      "Tài khoản cần có email để cập nhật hồ sơ.",
    );
  }

  const hrTeams = normalizeHrTeams(input.hrTeams);

  await prisma.adminUser.update({
    where: { id: user.id },
    data: {
      fullName: input.fullName,
      position: input.position || "",
      hrTeams,
      active: true,
    },
    select: { id: true },
  });

  return getWorkspaceBoard(user);
}

/**
 * Mark an assigned task done without hydrating the full workspace board
 * (used by header notifications).
 */
export async function completeMyAssignedTask(
  user: SessionUser,
  taskId: string,
  updated: string,
  note = "",
): Promise<MyTasksPayload> {
  await updateWorkspaceTaskStatus(user, taskId, "done", updated, {
    action: "submit",
    note,
  });
  return listMyOpenAssignedTasks(user);
}
