import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi, zaloSendErrorStatus } from "@/lib/zalo/http";
import {
  zaloConversationIdSchema,
  zaloReactBodySchema,
} from "@/lib/zalo/schemas";
import { reactZaloMessage } from "@/lib/zalo/oa-send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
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
  const parsed = zaloReactBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_BODY" }, { status: 400, headers: NO_STORE });
  }
  try {
    const message = await reactZaloMessage({
      conversationId: idParsed.data,
      messageId: parsed.data.messageId,
      icon: parsed.data.icon,
      agentUserId: auth.user.id,
    });
    return NextResponse.json({ ok: true, message }, { headers: NO_STORE });
  } catch (err) {
    const code = err instanceof Error ? err.message : "SEND_FAILED";
    return NextResponse.json({ code }, { status: zaloSendErrorStatus(code), headers: NO_STORE });
  }
}
