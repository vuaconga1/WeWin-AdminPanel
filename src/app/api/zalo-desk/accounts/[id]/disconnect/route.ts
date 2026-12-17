import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { disconnectAccount } from "@/lib/zalo-desk/session-manager";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  clearSession: z.boolean().optional().default(false),
});

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("update");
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
    select: { id: true },
  });
  if (!exists) return jsonError("NOT_FOUND", 404);

  await disconnectAccount(id, parsed.data.clearSession);

  const row = await prisma.zaloDeskAccount.findUniqueOrThrow({
    where: { id },
    select: leanAccountSelect,
  });

  return NextResponse.json(
    { ok: true, account: toAccountDto(row) },
    { headers: NO_STORE },
  );
}
