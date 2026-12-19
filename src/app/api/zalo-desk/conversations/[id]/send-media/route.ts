import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deskUploadFileName } from "@/lib/zalo-desk/message-body";
import { sendTextBodySchema } from "@/lib/zalo-desk/schemas";
import { NextResponse } from "next/server";
import { ThreadType } from "zca-js";
import { ZaloDeskThreadType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertAccountAccess } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { checkSendRateLimit } from "@/lib/zalo-desk/rate-limit";
import {
  ZALO_DESK_MAX_MEDIA_BYTES,
  ZALO_DESK_MAX_VIDEO_BYTES,
} from "@/lib/zalo-desk/schemas";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { recordOutboundMessage } from "@/lib/zalo-desk/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function classifyMedia(file: File): {
  mediaType: "image" | "video" | "file";
  maxBytes: number;
  bodyFallback: string;
} {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  const isVideo =
    mime.startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(name);
  const isImage =
    mime.startsWith("image/") ||
    /\.(jpe?g|png|gif|webp|bmp)$/i.test(name);

  if (isVideo) {
    return {
      mediaType: "video",
      maxBytes: ZALO_DESK_MAX_VIDEO_BYTES,
      bodyFallback: "[Video]",
    };
  }
  if (isImage) {
    return {
      mediaType: "image",
      maxBytes: ZALO_DESK_MAX_MEDIA_BYTES,
      bodyFallback: "[Image]",
    };
  }
  return {
    mediaType: "file",
    maxBytes: ZALO_DESK_MAX_MEDIA_BYTES,
    bodyFallback: `[File] ${deskUploadFileName(file.name || "upload.bin").slice(0, 80)}`,
  };
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi("create");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const conversation = await prisma.zaloDeskConversation.findUnique({
    where: { id },
  });
  if (!conversation) return jsonError("NOT_FOUND", 404);

  const access = await assertAccountAccess(auth.user, conversation.accountId);
  if (!access.ok) return jsonError(access.code, access.status);

  const rate = checkSendRateLimit(conversation.accountId);
  if (rate) return jsonError(rate, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("INVALID_FORM", 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) return jsonError("FILE_REQUIRED", 400);

  const kind = classifyMedia(file);
  if (file.size <= 0 || file.size > kind.maxBytes) {
    return jsonError("FILE_TOO_LARGE", 400, {
      message:
        kind.mediaType === "video"
          ? "Video tối đa 25MB"
          : "File tối đa 8MB",
    });
  }

  const captionRaw = form.get("caption");
  const caption =
    typeof captionRaw === "string" ? captionRaw.trim().slice(0, 1000) : "";

  const rawMentions = form.get("mentions");
  let mentions;
  if (typeof rawMentions === "string") {
    if (conversation.threadType !== ZaloDeskThreadType.GROUP) return jsonError("GROUP_ONLY", 400);
    try {
      mentions = sendTextBodySchema.parse({ text: caption, mentions: JSON.parse(rawMentions) }).mentions;
    } catch {
      return jsonError("INVALID_MENTIONS", 400);
    }
  }

  let api = getLiveApi(conversation.accountId);
  if (!api) {
    await restoreAccount(conversation.accountId);
    api = getLiveApi(conversation.accountId);
  }
  if (!api) return jsonError("ACCOUNT_NOT_CONNECTED", 409);

  const safeName = deskUploadFileName(file.name || "upload.bin");
  const tmpDir = path.join(tmpdir(), `zalo-desk-${randomUUID()}`);
  const tmpPath = path.join(tmpDir, safeName);

  try {
    await mkdir(tmpDir, { recursive: true });
    const buf = Buffer.from(await file.arrayBuffer());
    await writeFile(tmpPath, buf);

    const threadType =
      conversation.threadType === ZaloDeskThreadType.GROUP
        ? ThreadType.Group
        : ThreadType.User;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await api.sendMessage(
      {
        msg: caption || "",
        mentions,
        attachments: [tmpPath],
      },
      conversation.threadId,
      threadType,
    );

    const body = caption || kind.bodyFallback;
    const zaloMsgId =
      result?.message?.msgId != null
        ? String(result.message.msgId)
        : result?.attachment?.[0]?.msgId != null
          ? String(result.attachment[0].msgId)
          : result?.msgId != null
            ? String(result.msgId)
            : null;

    const ownId = api.getOwnId() ?? "self";
    const recorded = await recordOutboundMessage({
      conversationId: conversation.id,
      fromId: ownId,
      fromName: auth.user.fullName || auth.user.username,
      sentByUserId: auth.user.id,
      body,
      mediaType: kind.mediaType,
      mediaUrl: null,
      zaloMsgId,
    });

    return NextResponse.json({ ok: true, ...recorded }, { headers: NO_STORE });
  } catch (err) {
    if (await retireRejectedSession(conversation.accountId, api, err)) {
      return jsonError("ZALO_SESSION_EXPIRED", 409);
    }
    const message = err instanceof Error ? err.message : "SEND_MEDIA_FAILED";
    return jsonError("SEND_MEDIA_FAILED", 502, { message });
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
