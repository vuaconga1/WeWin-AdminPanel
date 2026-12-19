import { NextResponse } from "next/server";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { stickersQuerySchema } from "@/lib/zalo-desk/schemas";
import {
  loadStickerCatalog,
  loadStickerPack,
  loadStickerSuggestKeywords,
  searchDeskStickers,
} from "@/lib/zalo-desk/sticker-catalog";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = stickersQuerySchema.safeParse({
    q: url.searchParams.get("q") || undefined,
    cateId: url.searchParams.get("cateId") || undefined,
    take: url.searchParams.get("take") || undefined,
    keywords: url.searchParams.get("keywords") || undefined,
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
    if (parsed.data.keywords) {
      const keywords = await loadStickerSuggestKeywords(accountId, api);
      return NextResponse.json({ ok: true, keywords }, { headers: NO_STORE });
    }
    if (parsed.data.q) {
      const stickers = await searchDeskStickers(
        api,
        parsed.data.q,
        parsed.data.take,
        accountId,
      );
      return NextResponse.json({ ok: true, stickers }, { headers: NO_STORE });
    }
    if (parsed.data.cateId) {
      const stickers = await loadStickerPack(accountId, api, parsed.data.cateId);
      return NextResponse.json(
        { ok: true, cateId: parsed.data.cateId, stickers },
        { headers: NO_STORE },
      );
    }
    const categories = await loadStickerCatalog(accountId, api);
    return NextResponse.json({ ok: true, categories }, { headers: NO_STORE });
  } catch (err) {
    if (await retireRejectedSession(accountId, api, err)) {
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    }
    const message = err instanceof Error ? err.message : "STICKERS_FAILED";
    return jsonError("STICKERS_FAILED", 502, { message });
  }
}
