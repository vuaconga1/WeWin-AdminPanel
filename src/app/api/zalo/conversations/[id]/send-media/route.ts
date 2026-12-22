import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi, zaloSendErrorStatus } from "@/lib/zalo/http";
import {
  zaloConversationIdSchema,
  zaloSendMediaMetaSchema,
} from "@/lib/zalo/schemas";
import {
  sendZaloImage,
  ZALO_OA_FILE_MAX_BYTES,
  ZALO_OA_GIF_MAX_BYTES,
  ZALO_OA_IMAGE_MAX_BYTES,
} from "@/lib/zalo/store";
import { sendZaloFile, sendZaloGif } from "@/lib/zalo/oa-send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function agentName(user: {
  fullName?: string | null;
  username?: string | null;
  email?: string | null;
}) {
  return user.fullName || user.username || user.email || "Admin";
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloApi("create");
  if (!auth.ok) return auth.response;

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

  const mime = (file.type || "").toLowerCase();
  const name = file.name || "file";
  const isGif = mime === "image/gif" || name.toLowerCase().endsWith(".gif");
  const isImage =
    mime === "image/jpeg" ||
    mime === "image/jpg" ||
    mime === "image/png" ||
    /\.(jpe?g|png)$/i.test(name);

  if (isImage && file.size > ZALO_OA_IMAGE_MAX_BYTES) {
    return NextResponse.json(
      { code: "IMAGE_TOO_LARGE" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (isGif && file.size > ZALO_OA_GIF_MAX_BYTES) {
    return NextResponse.json(
      { code: "GIF_TOO_LARGE" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!isImage && !isGif && file.size > ZALO_OA_FILE_MAX_BYTES) {
    return NextResponse.json(
      { code: "FILE_TOO_LARGE" },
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
    const common = {
      conversationId: idParsed.data,
      bytes,
      agentUserId: auth.user.id,
      agentName: agentName(auth.user),
    };
    const result = isGif
      ? await sendZaloGif({
          ...common,
          filename: name || "image.gif",
          caption: metaParsed.data.caption,
        })
      : isImage
        ? await sendZaloImage({
            ...common,
            mimeType: file.type || "image/jpeg",
            filename: name || "image.jpg",
            caption: metaParsed.data.caption,
          })
        : await sendZaloFile({
            ...common,
            mimeType: file.type || "application/octet-stream",
            filename: name,
          });
    return NextResponse.json(
      { ok: true, message: result.message, conversation: result.conversation },
      { headers: NO_STORE },
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : "SEND_FAILED";
    return NextResponse.json(
      { code },
      { status: zaloSendErrorStatus(code), headers: NO_STORE },
    );
  }
}
