import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  zaloConversationIdSchema,
  zaloMessagesQuerySchema,
} from "@/lib/zalo/schemas";
import {
  getZaloConversationDetail,
  markZaloConversationRead,
} from "@/lib/zalo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = zaloConversationIdSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_ID" },
      { status: 400, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const query = zaloMessagesQuerySchema.safeParse({
    before: url.searchParams.get("before") ?? undefined,
    take: url.searchParams.get("take") ?? undefined,
    refreshProfile: url.searchParams.get("refreshProfile") ?? undefined,
  });
  if (!query.success) {
    return NextResponse.json(
      { code: "INVALID_QUERY" },
      { status: 400, headers: NO_STORE },
    );
  }

  const conversation = await getZaloConversationDetail(idParsed.data, {
    before: query.data.before,
    take: query.data.take,
    forceEnrich: query.data.refreshProfile,
  });
  if (!conversation) {
    return NextResponse.json(
      { code: "NOT_FOUND" },
      { status: 404, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true, conversation }, { headers: NO_STORE });
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requirePanelApi();
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const idParsed = zaloConversationIdSchema.safeParse((await ctx.params).id);
  if (!idParsed.success) {
    return NextResponse.json(
      { code: "INVALID_ID" },
      { status: 400, headers: NO_STORE },
    );
  }

  let body: { action?: string } = {};
  try {
    body = (await request.json()) as { action?: string };
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE },
    );
  }

  if (body.action !== "mark_read") {
    return NextResponse.json(
      { code: "UNSUPPORTED_ACTION" },
      { status: 400, headers: NO_STORE },
    );
  }

  const ok = await markZaloConversationRead(idParsed.data);
  if (!ok) {
    return NextResponse.json(
      { code: "NOT_FOUND" },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
