import { NextResponse } from "next/server";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { stickerCdnUrl } from "@/lib/zalo-desk/media-parse";
import { stickersQuerySchema } from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = stickersQuerySchema.safeParse({
    q: url.searchParams.get("q") || undefined,
    take: url.searchParams.get("take") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const accountId = url.searchParams.get("accountId");
  if (!accountId) return jsonError("ACCOUNT_REQUIRED", 400);

  const access = await assertAccountAccess(auth.user, accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  let api = getLiveApi(accountId);
  if (!api) {
    await restoreAccount(accountId).catch(() => false);
    api = getLiveApi(accountId);
  }
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);

  try {
    const ids = await api.getStickers(parsed.data.q);
    const slice = (Array.isArray(ids) ? ids : []).slice(0, parsed.data.take);
    if (slice.length === 0) {
      return NextResponse.json({ ok: true, stickers: [] }, { headers: NO_STORE });
    }

    const details = await api.getStickersDetail(slice);
    const stickers = (details ?? []).map((d) => ({
      id: d.id,
      cateId: d.cateId,
      type: d.type,
      text: d.text || "",
      thumbUrl:
        (d.stickerWebpUrl || d.stickerUrl || "").trim() || stickerCdnUrl(d.id),
    }));

    return NextResponse.json({ ok: true, stickers }, { headers: NO_STORE });
  } catch (err) {
    if (await retireRejectedSession(accountId, api, err)) {
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    }
    const message = err instanceof Error ? err.message : "STICKERS_FAILED";
    return jsonError("STICKERS_FAILED", 502, { message });
  }
}
