import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";
import { getQrImage, startQrLogin } from "@/lib/zalo-desk/session-manager";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("update");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!zaloDeskAccountIdSchema.safeParse(id).success) {
    return jsonError("INVALID_ID", 400);
  }

  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);

  const exists = await prisma.zaloDeskAccount.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!exists) return jsonError("NOT_FOUND", 404);

  let qrImageBase64: string | null = null;
  try {
    const started = await startQrLogin(id, { reuse: new URL(request.url).searchParams.get("reuse") === "1" });
    qrImageBase64 = started.qrImageBase64 ?? getQrImage(id);
  } catch (err) {
    const message = err instanceof Error ? err.message : "QR_START_FAILED";
    const row = await prisma.zaloDeskAccount.findUnique({
      where: { id },
      select: leanAccountSelect,
    });
    return NextResponse.json(
      {
        ok: false,
        code: "QR_START_FAILED",
        message,
        account: row ? toAccountDto(row) : null,
        qrImageBase64: null,
      },
      { status: 502, headers: NO_STORE },
    );
  }

  const row = await prisma.zaloDeskAccount.findUniqueOrThrow({
    where: { id },
    select: leanAccountSelect,
  });

  return NextResponse.json(
    {
      ok: true,
      account: toAccountDto(row),
      qrImageBase64,
    },
    { headers: NO_STORE },
  );
}
