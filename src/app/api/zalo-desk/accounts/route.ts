import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isAdminRole } from "@/lib/roles";
import {
  canCreateZaloDeskAccount,
  listAccessibleAccountIds,
} from "@/lib/zalo-desk/access";
import { isZaloDeskCampusLabel } from "@/lib/zalo-desk/branch-slot";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { createAccountBodySchema } from "@/lib/zalo-desk/schemas";
import { ensureRestoreStarted } from "@/lib/zalo-desk/session-manager";
import { listAccountsForAccess, toAccountDto, leanAccountSelect } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  ensureRestoreStarted();

  const access = await listAccessibleAccountIds(auth.user);
  const accounts = await listAccountsForAccess(access);
  return NextResponse.json({ ok: true, accounts }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;
  if (!canCreateZaloDeskAccount(auth.user.role)) {
    return jsonError("ZALO_DESK_CREATE_FORBIDDEN", 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = createAccountBodySchema.safeParse(body ?? {});
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const label = parsed.data.label ?? "Zalo nick";
  // Campus shared slots (XVNT / NTL) are ADMIN-only.
  if (isZaloDeskCampusLabel(label) && !isAdminRole(auth.user.role)) {
    return jsonError("ZALO_DESK_CREATE_FORBIDDEN", 403);
  }

  const row = await prisma.zaloDeskAccount.create({
    data: {
      label,
      createdById: auth.user.id,
    },
    select: leanAccountSelect,
  });

  // Creator (non-admin) gets an automatic grant so they can use the nick.
  if (!isAdminRole(auth.user.role)) {
    await prisma.zaloDeskAccountGrant.create({
      data: { accountId: row.id, userId: auth.user.id },
    });
  }

  return NextResponse.json(
    { ok: true, account: toAccountDto(row) },
    { status: 201, headers: NO_STORE },
  );
}
