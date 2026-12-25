// Idempotent local seed script for visualizing Workspace Kanban, Workflow, and Reports.
// Run: npx tsx scripts/seed-workspace-demo.ts
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";

loadEnvConfig(process.cwd(), true);

const dbHost = new URL(process.env.DATABASE_URL || "").hostname;
if (!["127.0.0.1", "localhost"].includes(dbHost)) {
  throw new Error(`Refusing to seed demo data on non-local DB host: ${dbHost}`);
}

const prisma = new PrismaClient();
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const ts = (iso: string) => new Date(iso);

async function main() {
  const admin = await prisma.adminUser.findFirst({
    where: { role: "ADMIN" },
    select: { id: true, email: true },
  });
  if (!admin?.email) throw new Error("No ADMIN user found to own demo records.");

  const staffRows = await prisma.adminUser.findMany({
    where: { active: true },
    select: { email: true, fullName: true },
    take: 10,
  });
  const staffEmails = staffRows.map((s) => s.email.toLowerCase());
  const pick = (index: number) => staffEmails[index % staffEmails.length];

  const existingTeam = await prisma.workspaceTeam.findFirst({
    select: { id: true, name: true, leaderEmail: true },
  });
  const itTeamId = existingTeam?.id ?? "demo-ws-team-it";
  const itLeader = existingTeam?.leaderEmail || admin.email;

  if (!existingTeam) {
    await prisma.workspaceTeam.upsert({
      where: { id: itTeamId },
      update: {},
      create: { id: itTeamId, name: "IT Demo", leaderEmail: itLeader, versionToken: "demo-v1" },
    });
  }

  const acaTeamId = "demo-ws-team-aca";
  const mktTeamId = "demo-ws-team-mkt";
  await prisma.workspaceTeam.upsert({
    where: { id: acaTeamId },
    update: { name: "ACA Demo", leaderEmail: pick(1) },
    create: { id: acaTeamId, name: "ACA Demo", leaderEmail: pick(1), versionToken: "demo-v1" },
  });
  await prisma.workspaceTeam.upsert({
    where: { id: mktTeamId },
    update: { name: "Marketing Demo", leaderEmail: pick(2) },
    create: { id: mktTeamId, name: "Marketing Demo", leaderEmail: pick(2), versionToken: "demo-v1" },
  });

  const proj1 = "demo-ws-proj-01";
  const proj2 = "demo-ws-proj-02";
  await prisma.workspaceProject.upsert({
    where: { id: proj1 },
    update: {},
    create: {
      id: proj1,
      createdById: admin.id,
      teamId: mktTeamId,
      name: "Chiến dịch Tuyển sinh Q1/2027",
      description: "Chuẩn bị nội dung, banner và landing page cho đợt tuyển sinh đầu năm.",
      startDate: d("2026-12-14"),
      dueDate: d("2026-12-31"),
      versionToken: "demo-v1",
      members: {
        create: [...new Set([pick(2), pick(3), pick(4), pick(5)])].map((email) => ({ email })),
      },
    },
  });
  await prisma.workspaceProject.upsert({
    where: { id: proj2 },
    update: {},
    create: {
      id: proj2,
      createdById: admin.id,
      teamId: acaTeamId,
      name: "Chuẩn hóa Đề thi Mock Test T12",
      description: "Biên tập, rà soát đáp án và tổng hợp kết quả Mock Test tháng 12/2026.",
      startDate: d("2026-12-15"),
      dueDate: d("2026-12-29"),
      versionToken: "demo-v1",
      members: {
        create: [...new Set([pick(1), pick(6), pick(7), pick(8)])].map((email) => ({ email })),
      },
    },
  });

  const tasks: Array<{
    id: string;
    teamId: string;
    projectId: string | null;
    parentId: string | null;
    name: string;
    description: string;
    status: "todo" | "doing" | "blocked" | "done";
    priority: "normal" | "high" | "urgent";
    start: string;
    due: string;
    dueTime: string | null;
    notificationTeams: string[];
    assignees: string[];
    createdAt: string;
    submittedAt?: string | null;
    completionNote?: string;
    reviewNote?: string;
    reviewedAt?: string | null;
    reviewedByEmail?: string | null;
    approvedAt?: string | null;
  }> = [
    {
      id: "demo-ws-task-01",
      teamId: mktTeamId,
      projectId: proj1,
      parentId: null,
      name: "Lên kế hoạch workshop IELTS tháng 1",
      description: "Chốt chủ đề, diễn giả, khung giờ và checklist truyền thông cho buổi workshop.",
      status: "todo",
      priority: "normal",
      start: "2026-12-26",
      due: "2026-12-30",
      dueTime: "17:00",
      notificationTeams: ["Marketing"],
      assignees: [pick(2)],
      createdAt: "2026-12-24T09:00:00+07:00",
    },
    {
      id: "demo-ws-task-02",
      teamId: itTeamId,
      projectId: null,
      parentId: null,
      name: "Chuẩn bị tài liệu họp giao ban cuối năm",
      description: "Tổng hợp số liệu vận hành hệ thống và đề xuất kế hoạch nâng cấp quý 1.",
      status: "todo",
      priority: "high",
      start: "2026-12-26",
      due: "2026-12-29",
      dueTime: "10:00",
      notificationTeams: ["IT"],
      assignees: [...new Set([pick(0), pick(3)])],
      createdAt: "2026-12-24T14:30:00+07:00",
    },
    {
      id: "demo-ws-task-03",
      teamId: acaTeamId,
      projectId: proj2,
      parentId: null,
      name: "Hoàn thiện bộ đề Mock Test Reading & Writing",
      description: "Gồm biên tập đề, rà soát đáp án và đóng gói file PDF phát cho học viên.",
      status: "doing",
      priority: "high",
      start: "2026-12-16",
      due: "2026-12-28",
      dueTime: "18:00",
      notificationTeams: ["ACA"],
      assignees: [...new Set([pick(1), pick(6)])],
      createdAt: "2026-12-15T08:30:00+07:00",
    },
    {
      id: "demo-ws-task-04",
      teamId: acaTeamId,
      projectId: proj2,
      parentId: "demo-ws-task-03",
      name: "Rà soát đáp án phần Reading Passage 2 & 3",
      description: "Kiểm tra lại câu hỏi True/False/Not Given và đối chiếu key chuẩn.",
      status: "doing",
      priority: "urgent",
      start: "2026-12-20",
      due: "2026-12-25",
      dueTime: "18:00",
      notificationTeams: ["ACA"],
      assignees: [pick(6)],
      createdAt: "2026-12-19T10:00:00+07:00",
      reviewNote: "Cần đối chiếu lại câu 27-32 theo đáp án bản gốc và bổ sung giải thích chi tiết.",
      reviewedAt: "2026-12-24T16:40:00+07:00",
      reviewedByEmail: admin.email,
    },
    {
      id: "demo-ws-task-05",
      teamId: mktTeamId,
      projectId: proj1,
      parentId: null,
      name: "Cập nhật landing page chương trình ưu đãi Tết",
      description: "Thay ảnh hero, cập nhật bảng học phí ưu đãi và kiểm tra form đăng ký tư vấn.",
      status: "blocked",
      priority: "urgent",
      start: "2026-12-15",
      due: "2026-12-22",
      dueTime: "17:00",
      notificationTeams: ["Marketing", "IT"],
      assignees: [...new Set([pick(2), pick(4), pick(5)])],
      createdAt: "2026-12-14T11:00:00+07:00",
    },
    {
      id: "demo-ws-task-06",
      teamId: mktTeamId,
      projectId: proj1,
      parentId: null,
      name: "Chờ phê duyệt ngân sách quảng cáo Facebook T1",
      description: "Đang chờ bộ phận kế toán xác nhận hạn mức chi tiêu theo 2 cơ sở NTL & XVNT.",
      status: "blocked",
      priority: "high",
      start: "2026-12-20",
      due: "2026-12-27",
      dueTime: null,
      notificationTeams: ["Marketing"],
      assignees: [pick(4)],
      createdAt: "2026-12-19T15:20:00+07:00",
    },
    {
      id: "demo-ws-task-07",
      teamId: acaTeamId,
      projectId: proj2,
      parentId: null,
      name: "Tổng hợp danh sách học viên thi thử đợt 12/2026",
      description: "Gộp danh sách từ cả 2 cơ sở, lọc trùng SĐT và phân phòng thi.",
      status: "doing",
      priority: "high",
      start: "2026-12-16",
      due: "2026-12-26",
      dueTime: "18:00",
      notificationTeams: ["ACA"],
      assignees: [...new Set([pick(7), pick(8)])],
      createdAt: "2026-12-15T13:00:00+07:00",
      submittedAt: "2026-12-25T09:15:00+07:00",
      completionNote:
        "Đã tổng hợp đủ 148 học viên và đối chiếu điểm danh.\nLink file: https://docs.google.com/spreadsheets/d/demo-mocktest-t12",
    },
    {
      id: "demo-ws-task-08",
      teamId: mktTeamId,
      projectId: proj1,
      parentId: null,
      name: "Thiết kế bộ banner tuyển sinh Xuân 2027",
      description: "Thiết kế 5 kích thước: Facebook cover, feed vuông, story, Zalo OA, banner web.",
      status: "doing",
      priority: "normal",
      start: "2026-12-14",
      due: "2026-12-23",
      dueTime: "17:00",
      notificationTeams: ["Marketing"],
      assignees: [pick(5)],
      createdAt: "2026-12-13T10:30:00+07:00",
      submittedAt: "2026-12-24T11:30:00+07:00",
      completionNote: "Đã xuất đủ 5 kích thước theo brand guideline mới. Nhờ admin kiểm tra và duyệt.",
    },
    {
      id: "demo-ws-task-09",
      teamId: itTeamId,
      projectId: null,
      parentId: null,
      name: "Kiểm tra sao lưu database hệ thống định kỳ",
      description: "Xác nhận bản backup tự động hằng ngày và thử nghiệm khôi phục trên môi trường local.",
      status: "done",
      priority: "normal",
      start: "2026-12-12",
      due: "2026-12-18",
      dueTime: "18:00",
      notificationTeams: ["IT"],
      assignees: [pick(0)],
      createdAt: "2026-12-12T08:00:00+07:00",
      submittedAt: "2026-12-17T16:20:00+07:00",
      completionNote: "Đã kiểm tra 7 bản backup gần nhất và restore thử thành công.",
      approvedAt: "2026-12-17T17:45:00+07:00",
      reviewedAt: "2026-12-17T17:45:00+07:00",
      reviewedByEmail: admin.email,
      reviewNote: "Kết quả tốt, tiếp tục duy trì lịch kiểm tra hằng tháng.",
    },
    {
      id: "demo-ws-task-10",
      teamId: acaTeamId,
      projectId: proj2,
      parentId: "demo-ws-task-03",
      name: "Biên tập đề Writing Task 1 & Task 2",
      description: "Chọn biểu đồ mới, viết prompt chuẩn format IELTS và kiểm tra lỗi chính tả.",
      status: "done",
      priority: "normal",
      start: "2026-12-16",
      due: "2026-12-20",
      dueTime: "17:00",
      notificationTeams: ["ACA"],
      assignees: [pick(1)],
      createdAt: "2026-12-16T09:00:00+07:00",
      submittedAt: "2026-12-21T10:00:00+07:00",
      completionNote: "Đã hoàn thành và gửi file PDF chuẩn in ấn.",
      approvedAt: "2026-12-21T14:00:00+07:00",
      reviewedAt: "2026-12-21T14:00:00+07:00",
      reviewedByEmail: admin.email,
      reviewNote: "Đã duyệt nội dung (lưu ý hoàn thành trễ 1 ngày).",
    },
  ];

  // Create parent tasks before subtasks.
  const ordered = [
    ...tasks.filter((t) => !t.parentId),
    ...tasks.filter((t) => Boolean(t.parentId)),
  ];

  for (const t of ordered) {
    const data = {
      createdById: admin.id,
      teamId: t.teamId,
      projectId: t.projectId,
      parentId: t.parentId,
      name: t.name,
      description: t.description,
      status: t.status,
      priority: t.priority,
      startDate: d(t.start),
      dueDate: d(t.due),
      dueTime: t.dueTime,
      notificationTeams: t.notificationTeams,
      notificationEmails: [] as string[],
      submittedAt: t.submittedAt ? ts(t.submittedAt) : null,
      completionNote: t.completionNote ?? "",
      reviewNote: t.reviewNote ?? "",
      reviewedAt: t.reviewedAt ? ts(t.reviewedAt) : null,
      reviewedByEmail: t.reviewedByEmail ?? null,
      approvedAt: t.approvedAt ? ts(t.approvedAt) : null,
      versionToken: "demo-v1",
      createdAt: ts(t.createdAt),
    };
    await prisma.workspaceTask.upsert({
      where: { id: t.id },
      update: data,
      create: { id: t.id, ...data },
    });
    await prisma.workspaceTaskAssignee.deleteMany({ where: { taskId: t.id } });
    await prisma.workspaceTaskAssignee.createMany({
      data: t.assignees.map((email) => ({ taskId: t.id, email })),
    });
  }

  console.log(
    `Seeded 2 demo teams (plus existing "${existingTeam?.name || "IT Demo"}"), 2 demo projects, and ${tasks.length} demo tasks successfully.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
