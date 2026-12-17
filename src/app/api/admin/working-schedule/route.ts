import { createWorkingScheduleHandler } from "@/server/working-schedule-server.mjs";
import { requirePanelApi } from "@/lib/api-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function isAdminRequest(_request: Request): Promise<boolean> {
  const auth = await requirePanelApi({ allowTeaching: true, page: "home.working-schedule" });
  return auth.ok === true;
}

export const GET = createWorkingScheduleHandler(isAdminRequest);
