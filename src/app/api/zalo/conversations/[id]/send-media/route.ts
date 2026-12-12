import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import {
  zaloConversationIdSchema,
  zaloSendMediaMetaSchema,
} from "@/lib/zalo/schemas";
import {
  sendZaloImage,
  ZALO_OA_IMAGE_MAX_BYTES,
} from "@/lib/zalo/store";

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

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { code: "INVALID_FORM" },
      { status: 400, headers: NO_STORE },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { code: "FILE_REQUIRED" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size <= 0) {
    return NextResponse.json(
      { code: "EMPTY_FILE" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (file.size > ZALO_OA_IMAGE_MAX_BYTES) {
    return NextResponse.json(
      { code: "IMAGE_TOO_LARGE" },
      { status: 400, headers: NO_STORE },
    );
  }

  const metaParsed = zaloSendMediaMetaSchema.safeParse({
    caption: form.get("caption")?.toString() ?? undefined,
  });
  if (!metaParsed.success) {
    return NextResponse.json(
      { code: "INVALID_CAPTION" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await sendZaloImage({
      conversationId: idParsed.data,
      bytes,
      mimeType: file.type || "image/jpeg",
      filename: file.name || "image.jpg",
      caption: metaParsed.data.caption,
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
          : code === "INVALID_IMAGE_TYPE" ||
              code === "EMPTY_FILE" ||
              code === "IMAGE_TOO_LARGE"
            ? 400
            : 502;
    return NextResponse.json({ code }, { status, headers: NO_STORE });
  }
}
