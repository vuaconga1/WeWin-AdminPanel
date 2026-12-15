import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { isHistorySyncRunning } from "@/lib/zalo-desk/history-sync";
import { phoneSyncExtras } from "@/lib/zalo-desk/phone-sync";
import { getQrImage } from "@/lib/zalo-desk/session-manager";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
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

  return NextResponse.json(
    {
      ok: true,
      account: toAccountDto(row, {
        historyCatchUpRunning: isHistorySyncRunning(id),
        ...phoneSyncExtras(id),
      }),
      qrImageBase64: getQrImage(id),
    },
    { headers: NO_STORE },
  );
}
