/** Recover queued assignments after a VPS restart, even without another task edit. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build"
      && process.env.RESEND_API_KEY?.trim()) {
    const { flushAssignmentMail } = await import("@/lib/workspace/assignment-mail");
    setInterval(flushAssignmentMail, 15_000).unref();
  }
}
