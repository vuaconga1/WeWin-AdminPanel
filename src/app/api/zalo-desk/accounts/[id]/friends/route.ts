import { NextResponse } from "next/server";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { ensureLiveApi } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { friendsQuerySchema, zaloDeskAccountIdSchema } from "@/lib/zalo-desk/schemas";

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
    const friends = await api.getAllFriends(Math.min(parsed.data.take, 200), 1);
    const q = parsed.data.q?.toLowerCase();
    const items = (friends ?? [])
      .map((f) => ({
        id: String(f.userId || "").trim(),
        displayName: String(f.displayName || f.zaloName || f.userId || "").slice(
          0,
          120,
        ),
        avatarUrl: String(f.avatar || "").trim() || null,
        phone: String(f.phoneNumber || "").trim() || null,
      }))
      .filter((f) => f.id)
      .filter((f) => {
        if (!q) return true;
        return (
          f.displayName.toLowerCase().includes(q) ||
          (f.phone != null && f.phone.includes(q)) ||
          f.id.includes(q)
        );
      })
      .slice(0, parsed.data.take);

    return NextResponse.json(
      { ok: true, items, ownId: api.getOwnId() ?? null },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "FRIENDS_FAILED";
    return jsonError("FRIENDS_FAILED", 502, { message });
  }
}