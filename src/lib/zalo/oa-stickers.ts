import catalog from "@/lib/zalo/oa-stickers.json";

export type OaStickerItem = { id: string; url: string };
export type OaStickerPack = {
  id: string;
  name: string;
  stickers: OaStickerItem[];
};

/** Public OA sticker packs snapshotted from stickers.zaloapp.com (hex attachment_id). */
export const OA_STICKER_PACKS: OaStickerPack[] = catalog as OaStickerPack[];

export function findOaSticker(id: string): OaStickerItem | null {
  const needle = id.trim();
  if (!needle) return null;
  for (const pack of OA_STICKER_PACKS) {
    const hit = pack.stickers.find((s) => s.id === needle);
    if (hit) return hit;
  }
  return null;
}

export function isOaStickerId(id: string): boolean {
  return /^[a-f0-9]{8,40}$/i.test(id.trim());
}
