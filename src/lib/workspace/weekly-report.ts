import "server-only";
import { prisma } from "@/lib/db";
import { deliverMail, escapeHtml } from "@/lib/mail";
import {
  isTaskOnTime,
  isTaskOverdue,
  isoDateOnly,
  normalizeEmail,
  normalizeVi,
  taskReportDepartments,
  vnToday,
} from "@/lib/workspace/constants";

type ReportTaskInput = {
  id: string;
  name: string;
  teamId: string;
  notificationTeams?: string[];
  status: "todo" | "doing" | "blocked" | "done";
  due: string;
  dueTime: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  completedAt: string | null;
  assignees: string[];
};

export type WeeklyReportSummary = {
  weekKey: string;
  periodStart: string;
  periodEnd: string;
  totalOpen: number;
  todoCount: number;
  doingCount: number;
  blockedCount: number;
  reviewCount: number;
  overdueCount: number;
  completedLast7Days: number;
  onTimeLast7Days: number;
  onTimeRate: number;
  teamStats: Array<{
    teamName: string;
    open: number;
    blocked: number;
    review: number;
    overdue: number;
    completedLast7Days: number;
    onTimeRate: number;
  }>;
  overdueTasks: Array<{
    name: string;
    teamName: string;
    assignees: string;
    due: string;
  }>;
  pendingReviewTasks: Array<{
    name: string;
    teamName: string;
    assignees: string;
    due: string;
  }>;
};

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDateOnly(d);
}

export function buildWeeklyReportSummary(input: {
  today: string;
  teams: Array<{ id: string; name: string }>;
  people: Array<{ email: string; fullName: string }>;
  tasks: ReportTaskInput[];
  now?: number;
}): WeeklyReportSummary {
  const now = input.now ?? Date.now();
  const periodEnd = input.today;
  const periodStart = addDays(input.today, -7);
  const startMs = new Date(`${periodStart}T00:00:00+07:00`).getTime();
  const nameMap = new Map(input.people.map((p) => [normalizeEmail(p.email), p.fullName]));
  const formatAssignees = (emails: string[]) =>
    emails.map((e) => nameMap.get(normalizeEmail(e)) || e).join(", ") || "—";
  const formatDepartments = (t: ReportTaskInput) =>
    taskReportDepartments(t, input.teams).join(", ") || "—";

  const openTasks = input.tasks.filter((t) => t.status !== "done");
  const reviewTasks = openTasks.filter((t) => Boolean(t.submittedAt));
  const overdueTasksRaw = openTasks.filter((t) =>
    isTaskOverdue({ status: t.status, due: t.due, dueTime: t.dueTime, submittedAt: t.submittedAt }, now),
  );
  const doneInWindow = input.tasks.filter((t) => {
    if (t.status !== "done") return false;
    const finished = t.approvedAt || t.completedAt || t.submittedAt;
    if (!finished) return false;
    const ms = new Date(finished).getTime();
    return Number.isFinite(ms) && ms >= startMs && ms <= now;
  });
  const onTimeInWindow = doneInWindow.filter((t) =>
    isTaskOnTime({
      status: t.status,
      due: t.due,
      dueTime: t.dueTime,
      submittedAt: t.submittedAt,
      completedAt: t.completedAt || t.approvedAt,
    }),
  );

  const doneIdSet = new Set(doneInWindow.map((t) => t.id));
  const onTimeIdSet = new Set(onTimeInWindow.map((t) => t.id));
  const deptBuckets = new Map<
    string,
    {
      teamName: string;
      open: number;
      blocked: number;
      review: number;
      overdue: number;
      completedLast7Days: number;
      onTimeLast7Days: number;
    }
  >();
  for (const t of input.tasks) {
    const depts = taskReportDepartments(t, input.teams);
    for (const deptName of depts) {
      const key = normalizeVi(deptName);
      let bucket = deptBuckets.get(key);
      if (!bucket) {
        bucket = {
          teamName: deptName,
          open: 0,
          blocked: 0,
          review: 0,
          overdue: 0,
          completedLast7Days: 0,
          onTimeLast7Days: 0,
        };
        deptBuckets.set(key, bucket);
      }
      if (t.status !== "done") {
        bucket.open += 1;
        if (t.submittedAt) bucket.review += 1;
        else if (t.status === "blocked") bucket.blocked += 1;
        if (
          isTaskOverdue(
            { status: t.status, due: t.due, dueTime: t.dueTime, submittedAt: t.submittedAt },
            now,
          )
        ) {
          bucket.overdue += 1;
        }
      } else if (doneIdSet.has(t.id)) {
        bucket.completedLast7Days += 1;
        if (onTimeIdSet.has(t.id)) bucket.onTimeLast7Days += 1;
      }
    }
  }
  const teamStats = [...deptBuckets.values()]
    .filter((row) => row.open > 0 || row.completedLast7Days > 0)
    .map((row) => ({
      teamName: row.teamName,
      open: row.open,
      blocked: row.blocked,
      review: row.review,
      overdue: row.overdue,
      completedLast7Days: row.completedLast7Days,
      onTimeRate: row.completedLast7Days
        ? Math.round((row.onTimeLast7Days * 100) / row.completedLast7Days)
        : 0,
    }))
    .sort((a, b) => a.teamName.localeCompare(b.teamName, "vi"));

  return {
    weekKey: `week-${input.today}`,
    periodStart,
    periodEnd,
    totalOpen: openTasks.length,
    todoCount: openTasks.filter((t) => !t.submittedAt && t.status === "todo").length,
    doingCount: openTasks.filter((t) => !t.submittedAt && t.status === "doing").length,
    blockedCount: openTasks.filter((t) => !t.submittedAt && t.status === "blocked").length,
    reviewCount: reviewTasks.length,
    overdueCount: overdueTasksRaw.length,
    completedLast7Days: doneInWindow.length,
    onTimeLast7Days: onTimeInWindow.length,
    onTimeRate: doneInWindow.length
      ? Math.round((onTimeInWindow.length * 100) / doneInWindow.length)
      : 0,
    teamStats,
    overdueTasks: overdueTasksRaw
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 15)
      .map((t) => ({
        name: t.name,
        teamName: formatDepartments(t),
        assignees: formatAssignees(t.assignees),
        due: t.due.split("-").reverse().join("/"),
      })),
    pendingReviewTasks: reviewTasks
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 15)
      .map((t) => ({
        name: t.name,
        teamName: formatDepartments(t),
        assignees: formatAssignees(t.assignees),
        due: t.due.split("-").reverse().join("/"),
      })),
  };
}

function renderWeeklyReportEmail(summary: WeeklyReportSummary, origin: string) {
  const url = `${origin}/workspace?tab=dashboard`;
  const rangeLabel = `${summary.periodStart.split("-").reverse().join("/")} – ${summary.periodEnd.split("-").reverse().join("/")}`;
  const subject = `[WeWIN] Báo cáo Workspace tuần (${rangeLabel})`;
  const textLines = [
    `Báo cáo tổng hợp công việc Workspace (${rangeLabel})`,
    `- Đang mở: ${summary.totalOpen} (Chưa bắt đầu: ${summary.todoCount}, Đang làm: ${summary.doingCount}, Đang vướng: ${summary.blockedCount}, Chờ duyệt: ${summary.reviewCount})`,
    `- Quá hạn: ${summary.overdueCount}`,
    `- Hoàn thành 7 ngày qua: ${summary.completedLast7Days} (Đúng hạn: ${summary.completedLast7Days ? `${summary.onTimeRate}%` : "—"})`,
  ];
  if (summary.overdueTasks.length) {
    textLines.push("", "Công việc quá hạn:");
    for (const item of summary.overdueTasks) {
      textLines.push(`  • ${item.name} (${item.teamName}) · ${item.assignees} · Hạn ${item.due}`);
    }
  }
  if (summary.pendingReviewTasks.length) {
    textLines.push("", "Công việc chờ duyệt:");
    for (const item of summary.pendingReviewTasks) {
      textLines.push(`  • ${item.name} (${item.teamName}) · ${item.assignees} · Hạn ${item.due}`);
    }
  }
  textLines.push("", `Xem chi tiết: ${url}`);

  const teamRowsHtml = summary.teamStats
    .map(
      (row) => `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(row.teamName)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${row.open}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${row.review}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;color:${row.overdue ? "#be123c" : "#334155"};">${row.overdue}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${row.completedLast7Days}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${row.completedLast7Days ? `${row.onTimeRate}%` : "—"}</td>
      </tr>`,
    )
    .join("");

  const listHtml = (items: WeeklyReportSummary["overdueTasks"], empty: string) =>
    items.length
      ? `<ul>${items
          .map(
            (i) =>
              `<li><strong>${escapeHtml(i.name)}</strong> (${escapeHtml(i.teamName)}) — ${escapeHtml(i.assignees)} · Hạn ${escapeHtml(i.due)}</li>`,
          )
          .join("")}</ul>`
      : `<p style="color:#64748b;">${escapeHtml(empty)}</p>`;

  const html = `
    <div style="font-family:Arial,sans-serif;color:#0d1b3e;line-height:1.5;">
      <h2 style="margin:0 0 8px;">Báo cáo Workspace hằng tuần</h2>
      <p style="margin:0 0 16px;color:#475569;">Kỳ báo cáo: <strong>${escapeHtml(rangeLabel)}</strong></p>
      <table style="border-collapse:collapse;margin-bottom:16px;">
        <tr>
          <td style="padding:8px 14px;background:#eef2ff;border-radius:8px;"><strong>${summary.totalOpen}</strong><br/><small>Đang mở</small></td>
          <td style="width:8px;"></td>
          <td style="padding:8px 14px;background:#fff0d4;border-radius:8px;"><strong>${summary.reviewCount}</strong><br/><small>Chờ duyệt</small></td>
          <td style="width:8px;"></td>
          <td style="padding:8px 14px;background:#fff1f2;border-radius:8px;color:#be123c;"><strong>${summary.overdueCount}</strong><br/><small>Quá hạn</small></td>
          <td style="width:8px;"></td>
          <td style="padding:8px 14px;background:#dcfce7;border-radius:8px;color:#166534;"><strong>${summary.completedLast7Days}</strong><br/><small>Hoàn thành 7 ngày (${summary.completedLast7Days ? `${summary.onTimeRate}%` : "—"} đúng hạn)</small></td>
        </tr>
      </table>
      ${
        teamRowsHtml
          ? `<h3 style="margin:16px 0 8px;">Theo Team</h3>
      <table style="border-collapse:collapse;width:100%;max-width:640px;font-size:13px;">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="padding:6px 10px;text-align:left;">Team</th>
            <th style="padding:6px 10px;text-align:right;">Đang mở</th>
            <th style="padding:6px 10px;text-align:right;">Chờ duyệt</th>
            <th style="padding:6px 10px;text-align:right;">Quá hạn</th>
            <th style="padding:6px 10px;text-align:right;">Xong (7 ngày)</th>
            <th style="padding:6px 10px;text-align:right;">Đúng hạn</th>
          </tr>
        </thead>
        <tbody>${teamRowsHtml}</tbody>
      </table>`
          : ""
      }
      <h3 style="margin:16px 0 6px;color:#be123c;">Công việc quá hạn</h3>
      ${listHtml(summary.overdueTasks, "Không có công việc quá hạn.")}
      <h3 style="margin:16px 0 6px;color:#a66b15;">Công việc chờ admin duyệt</h3>
      ${listHtml(summary.pendingReviewTasks, "Không có công việc chờ duyệt.")}
      <p style="margin-top:20px;"><a href="${escapeHtml(url)}" style="background:#0d1b3e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;">Mở Workspace Dashboard</a></p>
    </div>
  `;

  return { subject, text: textLines.join("\n"), html };
}

export async function dispatchWorkspaceWeeklyReport(options?: { force?: boolean }) {
  const today = vnToday();
  const weekKey = `week-${today}`;
  if (!options?.force) {
    const existing = await prisma.workspaceWeeklyDispatch.findUnique({
      where: { id: weekKey },
      select: { id: true },
    });
    if (existing) {
      return { ok: true, skipped: true as const, reason: "ALREADY_SENT", weekKey };
    }
  }

  const [settings, teams, accounts, tasks] = await Promise.all([
    prisma.workspaceSetting.findUnique({
      where: { id: "default" },
      select: { reportRecipientEmails: true, workspaceAdminEmails: true },
    }),
    prisma.workspaceTeam.findMany({ select: { id: true, name: true, leaderEmail: true } }),
    prisma.adminUser.findMany({
      select: { email: true, fullName: true, username: true, role: true },
    }),
    prisma.workspaceTask.findMany({
      select: {
        id: true,
        name: true,
        teamId: true,
        notificationTeams: true,
        status: true,
        dueDate: true,
        dueTime: true,
        submittedAt: true,
        approvedAt: true,
        assignees: { select: { email: true } },
        completions: { orderBy: { completedAt: "desc" }, take: 1, select: { completedAt: true } },
      },
    }),
  ]);

  const people = accounts.map((a) => ({
    email: a.email,
    fullName: a.fullName?.trim() || a.username || a.email,
  }));
  const admins = accounts.filter((a) => a.role === "ADMIN");

  const configured = (settings?.reportRecipientEmails || []).map(normalizeEmail).filter(Boolean);
  const recipients = configured.length
    ? [...new Set(configured)]
    : [
        ...new Set(
          [
            ...(settings?.workspaceAdminEmails || []),
            ...admins.map((a) => a.email),
            ...teams.map((t) => t.leaderEmail),
          ]
            .map(normalizeEmail)
            .filter(Boolean),
        ),
      ];

  if (!recipients.length) {
    return { ok: true, skipped: true as const, reason: "NO_RECIPIENTS", weekKey };
  }

  const summary = buildWeeklyReportSummary({
    today,
    teams: teams.map((t) => ({ id: t.id, name: t.name })),
    people,
    tasks: tasks.map((t) => ({
      id: t.id,
      name: t.name,
      teamId: t.teamId,
      notificationTeams: t.notificationTeams,
      status: t.status,
      due: isoDateOnly(t.dueDate),
      dueTime: t.dueTime,
      submittedAt: t.submittedAt?.toISOString() || null,
      approvedAt: t.approvedAt?.toISOString() || null,
      completedAt: t.completions[0]?.completedAt.toISOString() || null,
      assignees: t.assignees.map((a) => a.email),
    })),
  });

  const origin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || "https://admin.wewin.edu.vn";
  const mail = renderWeeklyReportEmail(summary, origin);

  let sent = 0;
  for (const email of recipients) {
    const result = await deliverMail({
      to: email,
      idempotencyKey: `workspace-weekly/${weekKey}/${email}`,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    if (result === "accepted") sent += 1;
  }

  if (sent > 0) {
    await prisma.workspaceWeeklyDispatch.upsert({
      where: { id: weekKey },
      create: { id: weekKey, sentAt: new Date() },
      update: { sentAt: new Date() },
    });
  }

  return { ok: true, skipped: false as const, weekKey, recipients: recipients.length, sent };
}
