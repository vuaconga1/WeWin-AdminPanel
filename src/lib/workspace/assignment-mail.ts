import "server-only";
import { prisma } from "@/lib/db";
import { deliverMail, escapeHtml } from "@/lib/mail";

const MAX_ATTEMPTS = 5;

// Claim a small batch atomically. A crashed worker releases the lease after two minutes.
export async function deliverAssignments() {
  if (!process.env.RESEND_API_KEY?.trim()) return;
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
    select: { id: true, email: true, actor: true, taskName: true, due: true, attempts: true },
  });
  const origin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || "https://admin.wewin.edu.vn";
  const url = origin + "/workspace?tab=my-tasks";
  for (const job of jobs) {
    const due = job.due.split("-").reverse().join("/");
    const intro = job.actor + " đã giao cho bạn một công việc trên Workspace.";
    const status = await deliverMail({
      to: job.email,
      idempotencyKey: "workspace-assignment/" + job.id,
      subject: "[WeWIN] Công việc mới · " + job.taskName.replace(/[\r\n]+/g, " "),
      text: [intro, job.taskName, "Hạn hoàn thành " + due, url].join("\n\n"),
      html: `<p>${escapeHtml(intro)}</p><p><strong>${escapeHtml(job.taskName)}</strong></p>
        <p>Hạn hoàn thành <strong>${escapeHtml(due)}</strong></p>
        <p><a href="${escapeHtml(url)}">Mở công việc của tôi</a></p>`,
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
