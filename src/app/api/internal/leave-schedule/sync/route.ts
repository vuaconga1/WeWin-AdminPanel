import { receiveLeaveSchedule } from "@/server/leave-schedule-server.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return receiveLeaveSchedule(request);
}
