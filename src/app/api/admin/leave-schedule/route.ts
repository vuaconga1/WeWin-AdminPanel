import { createLeaveScheduleHandler } from "@/server/leave-schedule-server.mjs";
import { requirePanelApi } from "@/lib/api-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function isAllowed(_request: Request): Promise<boolean> {
  const auth = await requirePanelApi({ allowTeaching: true, page: "home.leave-schedule" });
  return auth.ok === true;
}

export const GET = createLeaveScheduleHandler(isAllowed);
