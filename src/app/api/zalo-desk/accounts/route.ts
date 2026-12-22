import { canSee } from "@/lib/page-access";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  canCreateZaloDeskAccount,
  listAccessibleAccountIds,
} from "@/lib/zalo-desk/access";
import { canWrite } from "@/lib/page-access";
import { PERSONAL_DESK_LABEL } from "@/lib/zalo-desk/branch-slot";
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
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = createAccountBodySchema.safeParse(body ?? {});
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  const label = parsed.data.label ?? "Zalo nick";
  const personal = label === PERSONAL_DESK_LABEL;
  if (personal) {
    if (!canWrite(auth.user, "zalo.personal", "create")) {
      return jsonError("ZALO_DESK_CREATE_FORBIDDEN", 403);
    }
  } else {
    if (!canCreateZaloDeskAccount(auth.user.role)) {
      return jsonError("ZALO_DESK_CREATE_FORBIDDEN", 403);
    }
    if (!(canSee(auth.user, "zalo.ntl") && canSee(auth.user, "zalo.xvnt")) &&
        (!["NTL", "XVNT"].includes(label) || !canSee(auth.user, "zalo." + label.toLowerCase()))) {
      return jsonError("ZALO_DESK_ACCOUNT_FORBIDDEN", 403);
    }
  }
  const row = await prisma.zaloDeskAccount.create({
    data: {
      label: personal ? PERSONAL_DESK_LABEL : label,
      createdById: auth.user.id,
      ownerUserId: personal ? auth.user.id : null,
    },
    select: leanAccountSelect,
  });

  return NextResponse.json(
    { ok: true, account: toAccountDto(row) },
    { status: 201, headers: NO_STORE },
  );
}
