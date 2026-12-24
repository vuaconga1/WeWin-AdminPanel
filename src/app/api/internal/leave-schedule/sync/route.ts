import { receiveLeaveSchedule } from "@/server/leave-schedule-server.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = receiveLeaveSchedule;
