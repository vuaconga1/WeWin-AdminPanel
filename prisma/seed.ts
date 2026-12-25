import { randomUUID } from "node:crypto";
import {
  PrismaClient,
  AdminRole,
  PlacementBranch,
  Prisma,
  WorkspaceTaskStatus,
  WorkspaceTaskPriority,
} from "@prisma/client";
import { hashSync } from "bcryptjs";

const prisma = new PrismaClient();

function requireSeedPassword(): string {
  const pwd = process.env.ADMIN_SEED_PASSWORD?.trim();
  if (pwd && pwd.length >= 8) return pwd;
  if (process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_SEED_PASSWORD (≥8 chars) is required in production");
  }
  return "Admin123!";
}

async function main() {
  const email = (
    process.env.ADMIN_SEED_EMAIL?.trim() || "admin@wewin.local"
  ).toLowerCase();
  const username =
    process.env.ADMIN_SEED_USERNAME?.trim() || email.split("@")[0] || "admin";
  const password = requireSeedPassword();
  const passwordHash = hashSync(password, 12);

  await prisma.adminUser.upsert({
    where: { email },
    update: {
      username,
      passwordHash,
      fullName: "WeWIN Admin",
      role: AdminRole.ADMIN,
      campus: "XVNT",
    },
    create: {
      email,
      username,
      passwordHash,
      fullName: "WeWIN Admin",
      role: AdminRole.ADMIN,
      campus: "XVNT",
    },
  });

  const staffEmail = (
    process.env.OFFICE_SEED_EMAIL?.trim() || "staff@wewin.local"
  ).toLowerCase();
  const staffUsername =
    process.env.OFFICE_SEED_USERNAME?.trim() ||
    staffEmail.split("@")[0] ||
    "staff";
  const staffPassword =
    process.env.OFFICE_SEED_PASSWORD?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "Staff123!");
  if (staffPassword.length >= 8) {
    const staffHash = hashSync(staffPassword, 12);
    await prisma.adminUser.upsert({
      where: { email: staffEmail },
      update: {
        username: staffUsername,
        passwordHash: staffHash,
        fullName: "WeWIN Office",
        role: AdminRole.OFFICE,
        campus: "NTL",
      },
      create: {
        email: staffEmail,
        username: staffUsername,
        passwordHash: staffHash,
        fullName: "WeWIN Office",
        role: AdminRole.OFFICE,
        campus: "NTL",
      },
    });
  }

  const samples = [
    {
      externalId: "PT-1TAO",
      studentName: "Quản Trị Viên",
      branch: PlacementBranch.NTL,
      testLabel: "IELTS Placement Test — Listening",
      testSlug: "ielts-placement-listening",
      finishedAt: new Date("2026-11-22T14:39:00.000Z"),
      scoreCorrect: 34,
      scoreTotal: 40,
      scorePercent: 85,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "PT-1TAP",
      studentName: "Quản Trị Viên",
      branch: PlacementBranch.NTL,
      testLabel: "IELTS Placement Test — Writing",
      testSlug: "ielts-placement-writing",
      finishedAt: new Date("2026-11-22T14:55:00.000Z"),
      scoreCorrect: 0,
      scoreTotal: 0,
      scorePercent: null as number | null,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "PT-1TAR",
      studentName: "Quản Trị Viên",
      branch: PlacementBranch.NTL,
      testLabel: "IELTS Placement Test — Reading",
      testSlug: "ielts-placement-reading",
      finishedAt: new Date("2026-11-22T13:20:00.000Z"),
      scoreCorrect: 21,
      scoreTotal: 40,
      scorePercent: 53,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "PT-2BXN",
      studentName: "Nguyễn Văn A",
      branch: PlacementBranch.XVNT,
      testLabel: "IELTS Placement Test — Listening",
      testSlug: "ielts-placement-listening",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 5),
      scoreCorrect: 31,
      scoreTotal: 40,
      scorePercent: 77.5,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "PT-2BXO",
      studentName: "Trần Thị B",
      branch: PlacementBranch.XVNT,
      testLabel: "IELTS Placement Test — Reading",
      testSlug: "ielts-placement-reading",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 8),
      scoreCorrect: 10,
      scoreTotal: 19,
      scorePercent: 53,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "PT-3NTL",
      studentName: "Lê Minh C",
      branch: PlacementBranch.NTL,
      testLabel: "IELTS Placement Test — Listening",
      testSlug: "ielts-placement-listening",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 26),
      scoreCorrect: 28,
      scoreTotal: 40,
      scorePercent: 70,
      detailUrl: "",
      source: "ielts",
    },
    {
      externalId: "CB-1NTL",
      studentName: "Phạm Đức D",
      branch: PlacementBranch.NTL,
      testLabel: "Cambridge Placement — Starters",
      testSlug: "cambridge-starters",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 8),
      scoreCorrect: 18,
      scoreTotal: 25,
      scorePercent: 72,
      detailUrl: "",
      source: "cambridge",
    },
    {
      externalId: "CB-1XVN",
      studentName: "Hoàng Mai E",
      branch: PlacementBranch.XVNT,
      testLabel: "Cambridge Placement — Movers",
      testSlug: "cambridge-movers",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 12),
      scoreCorrect: 22,
      scoreTotal: 30,
      scorePercent: 73.3,
      detailUrl: "",
      source: "cambridge",
    },
    {
      externalId: "TC-1NTL",
      studentName: "Võ Anh F",
      branch: PlacementBranch.NTL,
      testLabel: "TOEIC Placement",
      testSlug: "toeic-placement",
      finishedAt: new Date(Date.now() - 1000 * 60 * 60 * 30),
      scoreCorrect: 65,
      scoreTotal: 100,
      scorePercent: 65,
      detailUrl: "",
      source: "toeic",
    },
  ];

  // Drop legacy demo ids so re-seed matches the current sample set.
  await prisma.placementAttempt.deleteMany({
    where: { externalId: { startsWith: "seed-" } },
  });

  for (const row of samples) {
    await prisma.placementAttempt.upsert({
      where: { externalId: row.externalId },
      update: { ...row },
      create: { ...row },
    });
  }

  // Fastbots Chat History: drop seed fixtures only. Live rows come from webhooks.
  await prisma.fastbotsConversation.deleteMany({
    where: {
      OR: [
        { externalId: { startsWith: "seed-" } },
        { tags: { has: "seed" } },
      ],
    },
  });

  // --- Workspace (HR / teams / projects / tasks) ---
  await prisma.workspaceSetting.upsert({
    where: { id: "default" },
    update: {
      reportHour: 8,
      reportMinute: 30,
      workspaceAdminEmails: [email],
    },
    create: {
      id: "default",
      reportHour: 8,
      reportMinute: 30,
      workspaceAdminEmails: [email],
    },
  });

  const hrPeople = [
    {
      email,
      fullName: "WeWIN Admin",
      position: "OFFICE MANAGER",
      hrTeams: ["Leader", "IT"],
    },
    {
      email: staffEmail,
      fullName: "WeWIN Office",
      position: "OFFICE ADMIN",
      hrTeams: ["IT"],
    },
    {
      email: "phuong@wewin.local",
      fullName: "Hà Phương",
      position: "ACADEMIC MANAGER",
      hrTeams: ["ACA", "Leader"],
    },
    {
      email: "anh@wewin.local",
      fullName: "Minh Anh",
      position: "ACADEMIC COORDINATOR",
      hrTeams: ["ACA"],
    },
    {
      email: "nam@wewin.local",
      fullName: "Hoàng Nam",
      position: "IT",
      hrTeams: ["IT", "Leader"],
    },
    {
      email: "vy@wewin.local",
      fullName: "Thảo Vy",
      position: "IT",
      hrTeams: ["IT"],
    },
    {
      email: "mai@wewin.local",
      fullName: "Ngọc Mai",
      position: "Marketing",
      hrTeams: ["Marketing", "Leader"],
    },
    {
      email: "truc@wewin.local",
      fullName: "Thanh Trúc",
      position: "Marketing",
      hrTeams: ["Marketing"],
    },
  ];

  const seedHash = hashSync(
    staffPassword.length >= 8 ? staffPassword : password,
    12,
  );
  for (const person of hrPeople) {
    const fallbackUsername = person.email.split("@")[0] || person.email;
    await prisma.adminUser.upsert({
      where: { email: person.email },
      update: {
        fullName: person.fullName,
        position: person.position,
        hrTeams: person.hrTeams,
        active: true,
      },
      create: {
        email: person.email,
        username: fallbackUsername,
        passwordHash: seedHash,
        fullName: person.fullName,
        role: person.email === email ? AdminRole.ADMIN : AdminRole.OFFICE,
        campus: "XVNT",
        position: person.position,
        hrTeams: person.hrTeams,
        active: true,
      },
    });
  }

  const existingTeams = await prisma.workspaceTeam.count();
  if (existingTeams === 0) {
    const vnToday = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(new Date());
    const day = (offset: number) => {
      const d = new Date(`${vnToday}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + offset);
      return d;
    };

    const teamDefs = [
      { name: "Học thuật", leaderEmail: "phuong@wewin.local" },
      { name: "Công nghệ", leaderEmail: "nam@wewin.local" },
      { name: "Vận hành", leaderEmail: "mai@wewin.local" },
    ];
    const teams = [];
    for (const def of teamDefs) {
      teams.push(
        await prisma.workspaceTeam.create({
          data: {
            name: def.name,
            leaderEmail: def.leaderEmail,
            versionToken: randomUUID(),
          },
        }),
      );
    }

    const projectDefs = [
      {
        name: "Chuẩn hóa bộ đề Cambridge",
        description:
          "Rà soát nội dung và thống nhất định dạng đề Starters, Movers.",
        people: ["phuong@wewin.local", "anh@wewin.local"],
        start: -13,
        due: 12,
      },
      {
        name: "Nâng cấp hệ thống Placement Test",
        description: "Đồng bộ kết quả kiểm tra đầu vào cho các cơ sở.",
        people: ["nam@wewin.local", "vy@wewin.local"],
        start: -12,
        due: 18,
      },
      {
        name: "Chuẩn bị chương trình Summer Camp",
        description:
          "Chốt lịch hoạt động và chuẩn bị tài liệu cho phụ huynh.",
        people: ["mai@wewin.local", "truc@wewin.local"],
        start: -11,
        due: 24,
      },
    ];
    const projects = [];
    for (let i = 0; i < projectDefs.length; i++) {
      const def = projectDefs[i];
      projects.push(
        await prisma.workspaceProject.create({
          data: {
            teamId: teams[i].id,
            name: def.name,
            description: def.description,
            startDate: day(def.start),
            dueDate: day(def.due),
            versionToken: randomUUID(),
            members: {
              create: def.people.map((memberEmail) => ({
                email: memberEmail,
              })),
            },
          },
        }),
      );
    }

    const taskDefs: Array<{
      name: string;
      team: number;
      status: WorkspaceTaskStatus;
      due: number;
      parent?: number;
      priority?: WorkspaceTaskPriority;
    }> = [
      { name: "Rà soát bộ đề Starters", team: 0, status: "doing", due: 2 },
      {
        name: "Kiểm tra script Listening Part 4",
        team: 0,
        status: "done",
        due: -3,
        parent: 0,
      },
      { name: "Đối chiếu đáp án Flyers", team: 0, status: "todo", due: 8 },
      { name: "Duyệt mẫu trang đề thi", team: 0, status: "done", due: -5 },
      {
        name: "Đồng bộ bảng điểm đầu vào",
        team: 1,
        status: "doing",
        due: 3,
      },
      {
        name: "Kiểm tra phân quyền hai cơ sở",
        team: 1,
        status: "blocked",
        due: -2,
        priority: "high",
      },
      {
        name: "Chốt danh sách trường tham gia",
        team: 2,
        status: "done",
        due: -5,
      },
      {
        name: "Soạn thư thông tin cho phụ huynh",
        team: 2,
        status: "todo",
        due: 6,
      },
      {
        name: "Chuẩn bị danh sách vật tư",
        team: 2,
        status: "doing",
        due: -1,
      },
    ];

    const createdTaskIds: string[] = [];
    for (let i = 0; i < taskDefs.length; i++) {
      const def = taskDefs[i];
      const assigneePool = [
        ["phuong@wewin.local", "anh@wewin.local"],
        ["nam@wewin.local", "vy@wewin.local"],
        ["mai@wewin.local", "truc@wewin.local"],
      ][def.team];
      const task = await prisma.workspaceTask.create({
        data: {
          name: def.name,
          description: "",
          teamId: teams[def.team].id,
          projectId: projects[def.team].id,
          parentId:
            def.parent === undefined ? null : createdTaskIds[def.parent],
          status: def.status,
          priority: def.priority || "normal",
          startDate: day(-11 + def.team),
          dueDate: day(def.due),
          versionToken: randomUUID(),
          assignees: {
            create: [{ email: assigneePool[i % 2] }],
          },
        },
      });
      createdTaskIds.push(task.id);
    }
  }

  console.log(
    `Seeded admin ${email} / ${username}, staff ${staffEmail} / ${staffUsername}, ${samples.length} placements, workspace HR (Fastbots chats: webhook-only, no demo rows)`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
