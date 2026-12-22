import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi } from "@/lib/zalo/http";
import { OA_STICKER_PACKS } from "@/lib/zalo/oa-stickers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;
  return NextResponse.json(
    { ok: true, packs: OA_STICKER_PACKS },
    { headers: NO_STORE },
  );
}
