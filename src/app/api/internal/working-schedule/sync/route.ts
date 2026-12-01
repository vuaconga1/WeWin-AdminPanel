import { receiveWorkingSchedule } from "@/server/working-schedule-server.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = receiveWorkingSchedule;
