/** Recover queued assignments after a VPS restart, even without another task edit. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    if (process.env.RESEND_API_KEY?.trim()) {
      const { flushAssignmentMail } = await import("@/lib/workspace/assignment-mail");
      const { flushWeworkMail } = await import("@/lib/wework/mail");
      setInterval(flushAssignmentMail, 15_000).unref();
      setInterval(flushWeworkMail, 15_000).unref();
    }
    const { runWeworkRecurrence } = await import("@/lib/wework/recurrence");
    setInterval(() => {
      void runWeworkRecurrence().catch((error) => {
        console.error("[wework/recurrence]", error instanceof Error ? error.name : "unknown");
      });
    }, 60_000).unref();
  }
}
