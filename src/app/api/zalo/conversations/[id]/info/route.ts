import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi, zaloSendErrorStatus } from "@/lib/zalo/http";
import {
  zaloConversationIdSchema,
  zaloProfilePatchSchema,
} from "@/lib/zalo/schemas";
import {
  getOaConversationInfo,
  updateOaConversationProfile,
} from "@/lib/zalo/oa-profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;
  const idParsed = zaloConversationIdSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json({ code: "INVALID_ID" }, { status: 400, headers: NO_STORE });
  }
  const refresh = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    const info = await getOaConversationInfo(idParsed.data, { refresh });
    return NextResponse.json({ ok: true, info }, { headers: NO_STORE });
  } catch (err) {
    const code = err instanceof Error ? err.message : "INFO_FAILED";
    return NextResponse.json({ code }, { status: zaloSendErrorStatus(code), headers: NO_STORE });
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireZaloApi("create");
  if (!auth.ok) return auth.response;
  const idParsed = zaloConversationIdSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json({ code: "INVALID_ID" }, { status: 400, headers: NO_STORE });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ code: "INVALID_JSON" }, { status: 400, headers: NO_STORE });
  }
  const parsed = zaloProfilePatchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_BODY" }, { status: 400, headers: NO_STORE });
  }
  try {
    const info = await updateOaConversationProfile({
      conversationId: idParsed.data,
      ...parsed.data,
    });
    return NextResponse.json({ ok: true, info }, { headers: NO_STORE });
  } catch (err) {
    const code = err instanceof Error ? err.message : "UPDATE_FAILED";
    return NextResponse.json({ code }, { status: zaloSendErrorStatus(code), headers: NO_STORE });
  }
}
