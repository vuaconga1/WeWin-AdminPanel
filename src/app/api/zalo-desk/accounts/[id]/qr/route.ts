import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { isHistorySyncRunning } from "@/lib/zalo-desk/history-sync";
import { phoneSyncExtras } from "@/lib/zalo-desk/phone-sync";
import { getQrImage } from "@/lib/zalo-desk/session-manager";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";
import { jsonResponse, serverTimingHeader } from "@/lib/server-timing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const began = performance.now();
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);

  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: leanAccountSelect,
  });
  if (!row) return jsonError("NOT_FOUND", 404);

  const payload = {
    ok: true,
    account: toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(id),
      ...phoneSyncExtras(id),
    }),
    qrImageBase64: getQrImage(id),
  };
  const etag = '"' + createHash("sha256").update(JSON.stringify(payload)).digest("hex") + '"';
  const headers = { ...NO_STORE, ETag: etag };
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ...headers, "Server-Timing": serverTimingHeader(began) } });
  }
  return jsonResponse(payload, began, { headers });
}
