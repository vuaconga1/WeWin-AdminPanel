import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { canManageZaloDeskGrants } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lean user list for grant picker (ADMIN only). */
export async function GET() {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;
  if (!canManageZaloDeskGrants(auth.user.role)) {
    return jsonError("ADMIN_REQUIRED", 403);
  }

  const users = await prisma.adminUser.findMany({
    where: { role: { in: ["ADMIN", "OFFICE", "LEADER"] } },
    select: {
      id: true,
      username: true,
      fullName: true,
      email: true,
      role: true,
    },
    orderBy: { username: "asc" },
    take: 200,
  });

  return NextResponse.json({ ok: true, users }, { headers: NO_STORE });
}
