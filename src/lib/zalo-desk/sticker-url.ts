/** Public Zalo CDN used by Zalo Web for sticker webp preview. Client-safe. */
export function stickerCdnUrl(stickerId: number | string, size = 130): string {
  return `https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${encodeURIComponent(String(stickerId))}&size=${size}`;
}
