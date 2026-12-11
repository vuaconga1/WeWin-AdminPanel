import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  zaloConversationIdSchema,
  zaloReplyBodySchema,
} from "@/lib/zalo/schemas";
import { sendZaloReply } from "@/lib/zalo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

type Ctx = { params: Promise<{ id: string }> };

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

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON" },
      { status: 400, headers: NO_STORE },
    );
  }

  const parsed = zaloReplyBodySchema.safeParse(raw);
  if (!parsed.success) {
    const code =
      parsed.error.issues[0]?.message ||
      parsed.error.issues[0]?.code ||
      "INVALID_BODY";
    return NextResponse.json(
      { code: String(code) },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await sendZaloReply({
      conversationId: idParsed.data,
      text: parsed.data.text,
      agentUserId: auth.user.id,
      agentName:
        auth.user.fullName || auth.user.username || auth.user.email || "Admin",
    });
    return NextResponse.json(
      { ok: true, message: result.message, conversation: result.conversation },
      { headers: NO_STORE },
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : "SEND_FAILED";
    const status =
      code === "CONVERSATION_NOT_FOUND"
        ? 404
        : code === "ZALO_NOT_AUTHORIZED"
          ? 503
          : code === "EMPTY_TEXT" || code === "TEXT_TOO_LONG"
            ? 400
            : 502;
    return NextResponse.json({ code }, { status, headers: NO_STORE });
  }
}
