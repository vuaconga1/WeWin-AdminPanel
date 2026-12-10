import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import { zaloConversationsQuerySchema } from "@/lib/zalo/schemas";
import {
  listZaloConversations,
  scheduleConversationProfileBackfill,
} from "@/lib/zalo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const parsed = zaloConversationsQuerySchema.safeParse({
    q: url.searchParams.get("q") || undefined,
    unreadOnly: url.searchParams.get("unreadOnly") || undefined,
    take: url.searchParams.get("take") || undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_QUERY" },
      { status: 400, headers: NO_STORE },
    );
  }

  const conversations = await listZaloConversations(parsed.data);
  scheduleConversationProfileBackfill(conversations);
  return NextResponse.json({ ok: true, conversations }, { headers: NO_STORE });
}
