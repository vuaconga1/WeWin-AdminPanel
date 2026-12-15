import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { isHistorySyncRunning } from "@/lib/zalo-desk/history-sync";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  phoneSyncExtras,
  requestPhoneMessageSync,
} from "@/lib/zalo-desk/phone-sync";
import { repairPhoneSyncProfiles } from "@/lib/zalo-desk/profile";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount } from "@/lib/zalo-desk/session-manager";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  force: z.boolean().optional().default(false),
});

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);

  let raw: unknown = {};
  try {
    raw = await request.json();
  } catch {
    raw = {};
  }
  const parsed = bodySchema.safeParse(raw ?? {});
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const exists = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!exists) return jsonError("NOT_FOUND", 404);

  const api = getLiveApi(id);
  if (!api) {
    // Never await restore on this POST — zca-js login can block the Node
    // process for seconds and stall every other soft-nav/API.
    void restoreAccount(id).catch(() => false);
    return jsonError("NOT_CONNECTED", 409);
  }

  // Kick pull in the background; do not await requestSyncFromPhone here.
  void requestPhoneMessageSync(id, api, {
    force: parsed.data.force,
  })
    .then(() =>
      repairPhoneSyncProfiles(api, id).catch((err) => {
        console.warn("[zalo-desk] phone sync profile repair soft-fail", id, err);
      }),
    )
    .catch((err) => {
      console.warn("[zalo-desk] phone sync kick soft-fail", id, err);
    });

  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: leanAccountSelect,
  });
  if (!row) return jsonError("NOT_FOUND", 404);

  return NextResponse.json(
    {
      ok: true,
      started: true,
      skipped: false,
      reason: null,
      account: toAccountDto(row, {
        historyCatchUpRunning: isHistorySyncRunning(id),
        ...phoneSyncExtras(id),
      }),
    },
    { headers: NO_STORE },
  );
}
