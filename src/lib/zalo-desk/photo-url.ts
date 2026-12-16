const ZALO_PHOTO_HOST = /^https?:\/\/(?:[\w-]+\.)*(?:zdn|zadn)\.vn\//i;
const JXL_FILE = /\.jxl(?=[?#]|$)/i;

/**
 * Zalo stores chat photos as JPEG XL. Firefox blocks `image/jxl` in `<img>`
 * (Opaque Response Blocking) and the console then reports a 404. The same
 * object is also served as JPEG: `/jxl/….jxl` → `/jpg/….jpg`.
 * Returns null when the URL is not a Zalo JXL photo.
 */
export function zaloBrowserPhotoUrl(url: string): string | null {
  if (!ZALO_PHOTO_HOST.test(url) || !JXL_FILE.test(url)) return null;
  const next = url.replace(/\/jxl\//i, "/jpg/").replace(JXL_FILE, ".jpg");
  return next === url ? null : next;
}
