import { NextResponse } from "next/server";
import {
  authPanel,
  handleError,
  invalidInput,
  NO_STORE,
} from "@/lib/tickets/http";
import { bugsSeenSchema } from "@/lib/tickets/schemas";
import { markTicketsSidebarSeen } from "@/lib/sidebar-notices";

export const runtime = "nodejs";

/** Visiting /tickets marks new bug tickets as seen for the sidebar badge. */
export async function POST(request: Request) {
  const { user, error } = await authPanel("bugs");
  if (error) return error;

  const raw = (await request.json().catch(() => null)) ?? {};
  const parsed = bugsSeenSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(await markTicketsSidebarSeen(user.id), {
      headers: NO_STORE,
    });
  } catch (err) {
    return handleError("bugs:seen", err);
  }
}
