import { NextResponse } from "next/server";
import { jsonResponse } from "@/lib/server-timing";
import { NO_STORE, requireZaloApi } from "@/lib/zalo/http";
import { zaloConversationsQuerySchema } from "@/lib/zalo/schemas";
import { getOaHistorySyncStatus } from "@/lib/zalo/history-sync";
import {
  listZaloConversations,
  scheduleConversationProfileBackfill,
} from "@/lib/zalo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const started = performance.now();
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;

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

  const [conversations, sync] = await Promise.all([
    listZaloConversations(parsed.data),
    getOaHistorySyncStatus(),
  ]);
  scheduleConversationProfileBackfill(conversations);
  return jsonResponse({ ok: true, conversations, sync }, started, { headers: NO_STORE });
}
