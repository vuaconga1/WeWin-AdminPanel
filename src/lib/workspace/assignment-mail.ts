import "server-only";
import { prisma } from "@/lib/db";
import { deliverMail, escapeHtml } from "@/lib/mail";

const MAX_ATTEMPTS = 5;

// Claim a small batch atomically. A crashed worker releases the lease after two minutes.
export async function deliverAssignments() {
  if (!process.env.RESEND_API_KEY?.trim()) return;
  await deliverCompletionRequests();
  const now = new Date();
  const ready = await prisma.workspaceAssignmentMail.findMany({
    where: { sendAt: { lte: now } },
    orderBy: [{ sendAt: "asc" }, { id: "asc" }],
    take: 10,
    select: { id: true },
  });
  if (!ready.length) return;
  const jobs = await prisma.workspaceAssignmentMail.updateManyAndReturn({
    where: { id: { in: ready.map(row => row.id) }, sendAt: { lte: now } },
    data: { sendAt: new Date(Date.now() + 120_000), attempts: { increment: 1 } },
    select: { id: true, email: true, actor: true, taskName: true, due: true, kind: true, note: true, attempts: true },
  });
  const origin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || "https://admin.wewin.edu.vn";
  const url = origin + "/workspace?tab=my-tasks";
  for (const job of jobs) {
    const due = job.due.split("-").reverse().join("/");
    const cleanName = job.taskName.replace(/[\r\n]+/g, " ");
    const cleanNote = (job.note || "").trim();
    let subject = "[WeWIN] Công việc mới · " + cleanName;
    let intro = job.actor + " đã gửi thông báo công việc trên Workspace (giao trực tiếp hoặc qua phòng ban).";
    let extraLabel = "";
    if (job.kind === "returned") {
      subject = "[WeWIN] Cần chỉnh sửa công việc · " + cleanName;
      intro = job.actor + " đã yêu cầu chỉnh sửa lại công việc trên Workspace.";
      extraLabel = "Lý do yêu cầu sửa";
    } else if (job.kind === "approved") {
      subject = "[WeWIN] Đã duyệt hoàn thành · " + cleanName;
      intro = job.actor + " đã xác nhận hoàn thành công việc trên Workspace.";
      extraLabel = "Nhận xét";
    }
    const textParts = [intro, job.taskName, "Hạn hoàn thành " + due];
    if (cleanNote && extraLabel) textParts.push(`${extraLabel}: ${cleanNote}`);
    textParts.push(url);
    const noteHtml = cleanNote && extraLabel
      ? `<p><strong>${escapeHtml(extraLabel)}:</strong> ${escapeHtml(cleanNote).replace(/\n/g, "<br/>")}</p>`
      : "";
    const status = await deliverMail({
      to: job.email,
      idempotencyKey: `workspace-${job.kind || "assignment"}/` + job.id,
      subject,
      text: textParts.join("\n\n"),
      html: `<p>${escapeHtml(intro)}</p><p><strong>${escapeHtml(job.taskName)}</strong></p>
        <p>Hạn hoàn thành <strong>${escapeHtml(due)}</strong></p>
        ${noteHtml}
        <p><a href="${escapeHtml(url)}">Mở Workspace</a></p>`,
    });
    const where = { id: job.id, attempts: job.attempts };
    if (status === "retry" && job.attempts < MAX_ATTEMPTS) {
      const delay = 30_000 * 2 ** (job.attempts - 1) + Math.random() * 5000;
      await prisma.workspaceAssignmentMail.updateMany({ where, data: { sendAt: new Date(Date.now() + delay) } });
    } else {
      if (status !== "accepted") console.error("[workspace/mail] delivery failed", job.id);
      await prisma.workspaceAssignmentMail.deleteMany({ where });
    }
    if (jobs.length > 1) await new Promise(resolve => setTimeout(resolve, 550));
  }
}

async function deliverCompletionRequests() {
  const [jobs, settings, admins] = await Promise.all([
    prisma.workspaceTaskCompletion.findMany({ where: { emailSentAt: null, mailSendAt: { lte: new Date() } }, orderBy: { mailSendAt: "asc" }, take: 10,
      select: { id: true, taskName: true, actorEmail: true, completedAt: true, mailAttempts: true, task: { select: { completionNote: true } } } }),
    prisma.workspaceSetting.findUnique({ where: { id: "default" }, select: { workspaceAdminEmails: true } }),
    prisma.adminUser.findMany({ where: { role: "ADMIN" }, select: { email: true } }),
  ]);
  const recipients = [...new Set([...admins.map(a => a.email), ...(settings?.workspaceAdminEmails || [])].filter(Boolean))];
  const origin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || "https://admin.wewin.edu.vn";
  for (const job of jobs) {
    const claim = await prisma.workspaceTaskCompletion.updateMany({
      where: { id: job.id, emailSentAt: null, mailSendAt: { lte: new Date() }, mailAttempts: job.mailAttempts },
      data: { mailAttempts: { increment: 1 }, mailSendAt: new Date(Date.now() + 120_000) },
    });
    if (!claim.count) continue;
    const note = (job.task?.completionNote || "").trim();
    let accepted = recipients.length > 0;
    for (const email of recipients) {
      const result = await deliverMail({ to: email, idempotencyKey: `workspace-completion/${job.id}/${email}`,
        subject: `[WeWIN] Cần xác nhận hoàn thành · ${job.taskName.replace(/[\r\n]+/g, " ")}`,
        text: [
          `${job.actorEmail} đã báo hoàn thành: ${job.taskName}.`,
          `Thời điểm: ${job.completedAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`,
          note ? `Ghi chú bàn giao: ${note}` : "",
          `Vui lòng mở ${origin}/workspace?tab=tasks để xác nhận hoặc yêu cầu chỉnh sửa.`,
        ].filter(Boolean).join("\n"),
        html: `<p>${escapeHtml(job.actorEmail)} đã báo hoàn thành <strong>${escapeHtml(job.taskName)}</strong>.</p>${
          note ? `<p><strong>Ghi chú bàn giao:</strong> ${escapeHtml(note).replace(/\n/g, "<br/>")}</p>` : ""
        }<p><a href="${escapeHtml(origin)}/workspace?tab=tasks">Mở Workspace để duyệt hoặc trả lại</a></p>`,
      });
      if (result !== "accepted") accepted = false;
    }
    if (accepted) await prisma.workspaceTaskCompletion.updateMany({ where: { id: job.id, emailSentAt: null }, data: { emailSentAt: new Date() } });
    else {
      // Keep failed jobs for inspection; stop automatic retries after five attempts.
      const exhausted = job.mailAttempts + 1 >= MAX_ATTEMPTS;
      if (exhausted) console.error("[workspace/completion-mail] delivery failed", job.id);
      await prisma.workspaceTaskCompletion.updateMany({ where: { id: job.id, mailAttempts: job.mailAttempts + 1 },
        data: { mailSendAt: exhausted ? new Date("9999-01-01") : new Date(Date.now() + 30_000 * 2 ** job.mailAttempts) } });
    }
  }
}

let running = false;
export async function flushAssignmentMail() {
  if (running) return;
  running = true;
  try {
    await deliverAssignments();
  } catch (error) {
    console.error("[workspace/mail] worker failed", error instanceof Error ? error.name : "unknown");
  } finally {
    running = false;
  }
}
