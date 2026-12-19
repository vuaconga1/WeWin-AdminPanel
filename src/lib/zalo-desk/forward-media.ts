import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ThreadType, type API } from "zca-js";
import { ZaloDeskThreadType } from "@prisma/client";
import {
  deskOriginalFileName,
  deskUploadFileName,
  splitDeskFileBody,
} from "@/lib/zalo-desk/message-body";
import { zaloBrowserPhotoUrl } from "@/lib/zalo-desk/photo-url";
import {
  ZALO_DESK_MAX_MEDIA_BYTES,
  ZALO_DESK_MAX_VIDEO_BYTES,
} from "@/lib/zalo-desk/schemas";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";

const FORWARD_MEDIA_TYPES = new Set(["image", "gif", "video", "file", "voice"]);

export function isDeskForwardMedia(mediaType: string | null | undefined, body: string): boolean {
  if (mediaType && FORWARD_MEDIA_TYPES.has(mediaType)) return true;
  return /^\[(media|Image|GIF|Video|File|Voice)\]$/i.test(body.trim());
}

function mediaMaxBytes(mediaType: string | null | undefined): number {
  return mediaType === "video" ? ZALO_DESK_MAX_VIDEO_BYTES : ZALO_DESK_MAX_MEDIA_BYTES;
}

function downloadUrl(mediaUrl: string, mediaType: string | null | undefined): string {
  if (mediaType === "image" || mediaType === "gif") {
    return zaloBrowserPhotoUrl(mediaUrl) || mediaUrl;
  }
  return mediaUrl;
}

function fileNameForForward(opts: {
  mediaType: string | null | undefined;
  body: string;
  mediaUrl: string;
}): string {
  if (opts.mediaType === "file") {
    return deskUploadFileName(splitDeskFileBody(opts.body).name);
  }
  const fromUrl = opts.mediaUrl.split("?")[0]?.split("/").pop() || "";
  const cleaned = deskUploadFileName(deskOriginalFileName(fromUrl));
  if (/\.[a-z0-9]{2,5}$/i.test(cleaned)) return cleaned;
  if (opts.mediaType === "video") return "video.mp4";
  if (opts.mediaType === "gif") return "image.gif";
  if (opts.mediaType === "voice") return "voice.aac";
  return "image.jpg";
}

function captionForForward(mediaType: string | null | undefined, body: string): string {
  if (mediaType === "file") return splitDeskFileBody(body).caption;
  const trimmed = body.trim();
  if (!trimmed || /^\[(media|Image|GIF|Video|File|Voice)\]$/i.test(trimmed)) return "";
  return trimmed.slice(0, 1000);
}

async function downloadMedia(url: string, maxBytes: number): Promise<Buffer> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!response.ok) throw new Error("MEDIA_DOWNLOAD_FAILED");
  const buf = Buffer.from(await response.arrayBuffer());
  if (!buf.length || buf.length > maxBytes) throw new Error("MEDIA_DOWNLOAD_FAILED");
  return buf;
}

export async function forwardDeskMediaMessage(opts: {
  api: API;
  mediaType: string | null;
  mediaUrl: string;
  body: string;
  targets: Array<{ threadId: string; threadType: ZaloDeskThreadType }>;
}): Promise<{ success: number; fail: number }> {
  const url = downloadUrl(opts.mediaUrl, opts.mediaType);
  const buf = await downloadMedia(url, mediaMaxBytes(opts.mediaType));
  const fileName = fileNameForForward({
    mediaType: opts.mediaType,
    body: opts.body,
    mediaUrl: url,
  });
  const caption = captionForForward(opts.mediaType, opts.body);
  const tmpDir = path.join(tmpdir(), `zalo-desk-fwd-${randomUUID()}`);
  const tmpPath = path.join(tmpDir, fileName);
  await mkdir(tmpDir, { recursive: true });
  await writeFile(tmpPath, buf);

  let success = 0;
  let fail = 0;
  try {
    for (const target of opts.targets) {
      try {
        const type =
          target.threadType === ZaloDeskThreadType.GROUP
            ? ThreadType.Group
            : ThreadType.User;
        await withSyncTimeout(
          opts.api.sendMessage(
            { msg: caption, attachments: [tmpPath] },
            target.threadId,
            type,
          ),
          30_000,
        );
        success += 1;
      } catch {
        fail += 1;
      }
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return { success, fail };
}
