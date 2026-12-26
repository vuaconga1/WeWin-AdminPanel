import "server-only";
import { prisma } from "@/lib/db";
import { deliverMail, escapeHtml } from "@/lib/mail";

const MAX_ATTEMPTS = 5;

export async function deliverWeworkMail() {
  if (!process.env.RESEND_API_KEY?.trim()) return;
  const now = new Date();
  const ready = await prisma.weworkAssignmentMail.findMany({
    where: { sendAt: { lte: now } },
    orderBy: [{ sendAt: "asc" }, { id: "asc" }],
    take: 10,
    select: { id: true },
  });
  if (!ready.length) return;
  const jobs = await prisma.weworkAssignmentMail.updateManyAndReturn({
    where: { id: { in: ready.map((row) => row.id) }, sendAt: { lte: now } },
    data: { sendAt: new Date(Date.now() + 120_000), attempts: { increment: 1 } },
    select: { id: true, email: true, actor: true, taskName: true, due: true, attempts: true, kind: true },
  });
  const origin = process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.trim().replace(/\/+$/, "") || "https://admin.wewin.edu.vn";
  const url = origin + "/wework";
  for (const job of jobs) {
    const due = job.due ? job.due.split("-").reverse().join("/") : "không thời hạn";
    const intro =
      job.kind === "review"
        ? job.actor + " đã gửi công việc chờ bạn đánh giá."
        : job.actor + " đã giao việc cho bạn trên Quản lý công việc.";
    const status = await deliverMail({
      to: job.email,
      idempotencyKey: "wework-assignment/" + job.id,
      subject: "[WeWIN] " + (job.kind === "review" ? "Cần đánh giá · " : "Công việc mới · ") + job.taskName.replace(/[\r\n]+/g, " "),
      text: [intro, job.taskName, "Hạn hoàn thành " + due, url].join("\n\n"),
      html: `<p>${escapeHtml(intro)}</p><p><strong>${escapeHtml(job.taskName)}</strong></p>
        <p>Hạn hoàn thành <strong>${escapeHtml(due)}</strong></p>
        <p><a href="${escapeHtml(url)}">Mở Quản lý công việc</a></p>`,
    });
    const where = { id: job.id, attempts: job.attempts };
    if (status === "retry" && job.attempts < MAX_ATTEMPTS) {
      const delay = 30_000 * 2 ** (job.attempts - 1) + Math.random() * 5000;
      await prisma.weworkAssignmentMail.updateMany({ where, data: { sendAt: new Date(Date.now() + delay) } });
    } else {
      if (status !== "accepted") console.error("[wework/mail] delivery failed", job.id);
      await prisma.weworkAssignmentMail.deleteMany({ where });
    }
    if (jobs.length > 1) await new Promise((resolve) => setTimeout(resolve, 550));
  }
}

let running = false;
export async function flushWeworkMail() {
  if (running) return;
  running = true;
  try {
    await deliverWeworkMail();
  } catch (error) {
    console.error("[wework/mail] worker failed", error instanceof Error ? error.name : "unknown");
  } finally {
    running = false;
  }
}
