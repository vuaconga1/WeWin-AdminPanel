import { jsonResponse } from "@/lib/server-timing";
import { jsonError, NO_STORE, requireZaloApi } from "@/lib/zalo/http";
import {
  getOaHistorySyncStatus,
  scheduleOaHistorySync,
  scheduleOaRecentSync,
} from "@/lib/zalo/history-sync";
import { zaloHistorySyncBodySchema } from "@/lib/zalo/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const started = performance.now();
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;
  const sync = await getOaHistorySyncStatus();
  return jsonResponse({ ok: true, sync }, started, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const started = performance.now();
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;

  const raw = await request.json().catch(() => ({}));
  const parsed = zaloHistorySyncBodySchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return jsonError("INVALID_BODY", 400);
  }

  if (parsed.data.mode === "full") {
    scheduleOaHistorySync("manual");
  } else {
    scheduleOaRecentSync("inbox");
  }
  const sync = await getOaHistorySyncStatus();
  return jsonResponse({ ok: true, sync }, started, { headers: NO_STORE });
}
