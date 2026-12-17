import { canSee } from "@/lib/page-access";
import { isTeachingRole } from "@/lib/roles";
import { NextResponse } from "next/server";
import {
  aggregatePlacement,
  parsePlacementQuery,
} from "@/lib/aggregate-placement";
import {
  getSessionUser,
  isPanelRole,
  SessionError,
} from "@/lib/session";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json(
        { code: "LOGIN_REQUIRED" },
        { status: 401, headers: NO_STORE },
      );
    }
    if (!isPanelRole(user.role) || isTeachingRole(user.role)) {
      return NextResponse.json(
        { code: "FORBIDDEN_ROLE" },
        { status: 403, headers: NO_STORE },
      );
    }

    const url = new URL(request.url);
    const raw = Object.fromEntries(url.searchParams.entries());
    const parsed = parsePlacementQuery(raw);
    if (!parsed.ok) {
      return NextResponse.json(
        { code: "INVALID_INPUT" },
        { status: 400, headers: NO_STORE },
      );
    }

    if ((parsed.data.source !== "cambridge" && !canSee(user, "ielts.ielts")) ||
        (parsed.data.source !== "ielts" && !canSee(user, "ielts.cambridge"))) {
      return NextResponse.json({ code: "FORBIDDEN_ROLE" }, { status: 403, headers: NO_STORE });
    }
    const result = await aggregatePlacement(parsed.data);
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof SessionError) {
      return NextResponse.json(
        { code: error.code },
        { status: error.code === "LOGIN_REQUIRED" ? 401 : 403, headers: NO_STORE },
      );
    }
    console.error("[api/placement]", error);
    return NextResponse.json(
      { code: "SERVER_ERROR" },
      { status: 500, headers: NO_STORE },
    );
  }
}
