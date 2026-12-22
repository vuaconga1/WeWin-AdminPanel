import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi, zaloSendErrorStatus } from "@/lib/zalo/http";
import {
  zaloConversationIdSchema,
  zaloListTemplateBodySchema,
  zaloRequestInfoBodySchema,
  zaloZbsSendBodySchema,
} from "@/lib/zalo/schemas";
import {
  sendZaloListTemplate,
  sendZaloRequestUserInfo,
  sendZaloZbsTemplate,
  sendZaloZns,
} from "@/lib/zalo/oa-send";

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
  const body = raw as { kind?: string };
  const agent = {
    conversationId: idParsed.data,
    agentUserId: auth.user.id,
    agentName: auth.user.fullName || auth.user.username || auth.user.email || "Admin",
  };
  try {
    if (body.kind === "request_user_info") {
      const parsed = zaloRequestInfoBodySchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ code: "INVALID_TEMPLATE" }, { status: 400, headers: NO_STORE });
      }
      const result = await sendZaloRequestUserInfo({ ...agent, ...parsed.data });
      return NextResponse.json(
        { ok: true, message: result.message, conversation: result.conversation },
        { headers: NO_STORE },
      );
    }
    if (body.kind === "list") {
      const parsed = zaloListTemplateBodySchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ code: "INVALID_TEMPLATE" }, { status: 400, headers: NO_STORE });
      }
      const result = await sendZaloListTemplate({ ...agent, ...parsed.data });
      return NextResponse.json(
        { ok: true, message: result.message, conversation: result.conversation },
        { headers: NO_STORE },
      );
    }
    const parsed = zaloZbsSendBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ code: "INVALID_TEMPLATE" }, { status: 400, headers: NO_STORE });
    }
    const result =
      parsed.data.channel === "phone"
        ? await sendZaloZns({ ...agent, ...parsed.data })
        : await sendZaloZbsTemplate({ ...agent, ...parsed.data });
    return NextResponse.json(
      { ok: true, message: result.message, conversation: result.conversation },
      { headers: NO_STORE },
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : "SEND_FAILED";
    return NextResponse.json({ code }, { status: zaloSendErrorStatus(code), headers: NO_STORE });
  }
}
