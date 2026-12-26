import { NextResponse } from "next/server";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { ensureLiveApi } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { friendsQuerySchema, zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";

import { foldName, friendDirectory } from "@/lib/zalo-desk/friend-service";
import { deskPhoneMatches } from "@/lib/zalo-desk/phone-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const idParsed = zaloDeskAccountIdSchema.safeParse(id);
  if (!idParsed.success) return jsonError("INVALID_ID", 400);

  const access = await assertAccountAccess(auth.user, id);
  if (!access.ok) return jsonError(access.code, access.status);

  const url = new URL(request.url);
  const parsed = friendsQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? undefined,
    take: url.searchParams.get("take") ?? undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const api = await ensureLiveApi(id);
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);

  try {
    const friends = await friendDirectory(api);
    const q = foldName(parsed.data.q || "");
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return jsonError("INVALID_QUERY", 400);
    const matches = friends.filter(f => !q || foldName(f.displayName).includes(q) ||
      f.id.includes(q) || f.phone?.includes(q) || deskPhoneMatches(f.phone, q));
    const order = url.searchParams.get("sort");
    if (order === "asc" || order === "desc") {
      const collator = new Intl.Collator("vi", { sensitivity: "base", numeric: true });
      matches.sort((a, b) => (collator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id)) * (order === "desc" ? -1 : 1));
    }
    const items = matches.slice(offset, offset + parsed.data.take);

    return NextResponse.json(
      { ok: true, items, total: matches.length, hasMore: offset + items.length < matches.length, ownId: api.getOwnId() ?? null },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (await retireRejectedSession(id, api, err)) return jsonError("ZALO_SESSION_EXPIRED", 409);
    return jsonError("FRIENDS_FAILED", 502);
  }
}
