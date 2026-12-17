import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertAccountAccess, canManageZaloDeskGrants } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { disconnectAccount } from "@/lib/zalo-desk/session-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Delete a Zalo nick (ADMIN only). Stops the live session, then removes the row;
 * conversations/messages/grants cascade, contacts keep data (primaryAccountId -> null).
 */
export async function DELETE(_request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("delete");
  if (!auth.ok) return auth.response;
  if (!canManageZaloDeskGrants(auth.user.role)) {
    return jsonError("ZALO_DESK_ACCOUNT_FORBIDDEN", 403);
  }

  const { id } = await ctx.params;
  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  const exists = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!exists) return jsonError("NOT_FOUND", 404);

  try {
    await disconnectAccount(id, true);
  } catch (err) {
    console.error("[zalo-desk/accounts DELETE] disconnect", err);
  }
  await prisma.zaloDeskAccount.delete({ where: { id } });

  return NextResponse.json({ ok: true, id }, { headers: NO_STORE });
}
