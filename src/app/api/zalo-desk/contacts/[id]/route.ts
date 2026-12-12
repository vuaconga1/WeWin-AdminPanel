import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { listAccessibleAccountIds } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { patchContactBodySchema } from "@/lib/zalo-desk/schemas";
import { isAdminRole } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = patchContactBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const existing = await prisma.zaloDeskContact.findUnique({ where: { id } });
  if (!existing) return jsonError("NOT_FOUND", 404);

  if (!isAdminRole(auth.user.role)) {
    const access = await listAccessibleAccountIds(auth.user);
    const allowed =
      existing.ownerUserId === auth.user.id ||
      (existing.primaryAccountId &&
        access !== "all" &&
        access.includes(existing.primaryAccountId));
    if (!allowed) return jsonError("CONTACT_FORBIDDEN", 403);
  }

  if (parsed.data.primaryAccountId) {
    const access = await listAccessibleAccountIds(auth.user);
    if (
      access !== "all" &&
      !access.includes(parsed.data.primaryAccountId) &&
      !isAdminRole(auth.user.role)
    ) {
      return jsonError("ZALO_DESK_ACCOUNT_FORBIDDEN", 403);
    }
  }

  const row = await prisma.zaloDeskContact.update({
    where: { id },
    data: {
      displayName: parsed.data.displayName,
      phone: parsed.data.phone,
      pipelineStage: parsed.data.pipelineStage,
      tags: parsed.data.tags,
      ownerUserId: parsed.data.ownerUserId,
      primaryAccountId: parsed.data.primaryAccountId,
      notes: parsed.data.notes,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      contact: {
        id: row.id,
        zaloUserId: row.zaloUserId,
        displayName: row.displayName,
        phone: row.phone,
        pipelineStage: row.pipelineStage,
        tags: row.tags,
        ownerUserId: row.ownerUserId,
        primaryAccountId: row.primaryAccountId,
        notes: row.notes,
        updatedAt: row.updatedAt.toISOString(),
      },
    },
    { headers: NO_STORE },
  );
}
