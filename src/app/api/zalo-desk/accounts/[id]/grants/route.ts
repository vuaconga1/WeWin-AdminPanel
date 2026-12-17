import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertAccountAccess, canManageZaloDeskGrants } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  grantsPutBodySchema,
  zaloDeskAccountIdSchema,
} from "@/lib/zalo-desk/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;
  if (!canManageZaloDeskGrants(auth.user.role)) {
    return jsonError("ADMIN_REQUIRED", 403);
  }

  const { id } = await ctx.params;
  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  const account = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!account) return jsonError("NOT_FOUND", 404);

  const grants = await prisma.zaloDeskAccountGrant.findMany({
    where: { accountId: id },
    select: {
      userId: true,
      user: {
        select: {
          id: true,
          username: true,
          fullName: true,
          email: true,
          role: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json(
    {
      ok: true,
      grants: grants.map((g) => ({
        userId: g.userId,
        username: g.user.username,
        fullName: g.user.fullName,
        email: g.user.email,
        role: g.user.role,
      })),
    },
    { headers: NO_STORE },
  );
}

export async function PUT(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("update");
  if (!auth.ok) return auth.response;
  if (!canManageZaloDeskGrants(auth.user.role)) {
    return jsonError("ADMIN_REQUIRED", 403);
  }

  const { id } = await ctx.params;
  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = grantsPutBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const account = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!account) return jsonError("NOT_FOUND", 404);

  const uniqueIds = [...new Set(parsed.data.userIds)];
  if (uniqueIds.length > 0) {
    const users = await prisma.adminUser.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });
    if (users.length !== uniqueIds.length) {
      return jsonError("INVALID_USER_IDS", 400);
    }
  }

  await prisma.$transaction([
    prisma.zaloDeskAccountGrant.deleteMany({ where: { accountId: id } }),
    ...(uniqueIds.length
      ? [
          prisma.zaloDeskAccountGrant.createMany({
            data: uniqueIds.map((userId) => ({ accountId: id, userId })),
          }),
        ]
      : []),
  ]);

  return NextResponse.json({ ok: true, userIds: uniqueIds }, { headers: NO_STORE });
}
