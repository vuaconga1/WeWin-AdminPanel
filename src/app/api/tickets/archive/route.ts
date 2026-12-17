import { NextResponse } from "next/server";
import { authPanel, handleError, NO_STORE } from "@/lib/tickets/http";
import { listArchiveMonths } from "@/lib/tickets/service";

export const runtime = "nodejs";

export async function GET() {
  const { error } = await authPanel("archive");
  if (error) return error;

  try {
    return NextResponse.json(
      { months: await listArchiveMonths() },
      { headers: NO_STORE },
    );
  } catch (err) {
    return handleError("archive", err);
  }
}
