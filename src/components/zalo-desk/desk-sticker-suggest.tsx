"use client";

import { ChevronRight } from "lucide-react";
import type { DeskSticker } from "./desk-sticker-panel";

type Props = {
  stickers: DeskSticker[];
  busy: boolean;
  onSend: (sticker: DeskSticker) => void;
  onMore: () => void;
};

export function DeskStickerSuggest({ stickers, busy, onSend, onMore }: Props) {
  if (stickers.length === 0) return null;
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-[#eef0f2] bg-white px-2 py-1.5">
      {stickers.map((sticker) => (
        <button
          key={`${sticker.cateId}-${sticker.id}`}
          type="button"
          disabled={busy}
          title={sticker.text || "Sticker"}
          onClick={() => onSend(sticker)}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-lg hover:bg-[#f3f7fb] disabled:opacity-50"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={sticker.thumbUrl}
            alt={sticker.text || "sticker"}
            className="h-10 w-10 object-contain"
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
          />
        </button>
      ))}
      <button
        type="button"
        title="Xem thêm sticker"
        aria-label="Xem thêm sticker"
        onClick={onMore}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-[#e6e8eb] text-[#8a94a6] hover:bg-[#f3f7fb]"
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
