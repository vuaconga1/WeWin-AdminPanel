import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi, zaloSendErrorStatus } from "@/lib/zalo/http";
import {
  zaloConversationIdSchema,
  zaloStickerBodySchema,
} from "@/lib/zalo/schemas";
import { sendZaloSticker } from "@/lib/zalo/oa-send";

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
  const parsed = zaloStickerBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_STICKER" }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await sendZaloSticker({
      conversationId: idParsed.data,
      stickerId: parsed.data.stickerId,
      agentUserId: auth.user.id,
      agentName: auth.user.fullName || auth.user.username || auth.user.email || "Admin",
    });
    return NextResponse.json(
      { ok: true, message: result.message, conversation: result.conversation },
      { headers: NO_STORE },
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : "SEND_FAILED";
    return NextResponse.json({ code }, { status: zaloSendErrorStatus(code), headers: NO_STORE });
  }
}
