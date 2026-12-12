import "server-only";
import { readFile, stat } from "node:fs/promises";
import { imageSize } from "image-size";
import { Zalo } from "zca-js";

/** Softtynet requires this for sendMessage attachments / avatars. */
export async function deskImageMetadataGetter(filePath: string) {
  const [buf, st] = await Promise.all([readFile(filePath), stat(filePath)]);
  try {
    const dim = imageSize(buf);
    return {
      width: dim.width || 1,
      height: dim.height || 1,
      size: st.size,
    };
  } catch {
    return { width: 1, height: 1, size: st.size };
  }
}

export function createDeskZalo(opts?: { logging?: boolean }): Zalo {
  return new Zalo({
    selfListen: true,
    checkUpdate: false,
    logging: opts?.logging ?? false,
    imageMetadataGetter: deskImageMetadataGetter,
  });
}
