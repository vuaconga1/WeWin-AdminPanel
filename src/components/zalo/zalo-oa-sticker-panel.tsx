"use client";

import { OA_STICKER_PACKS } from "@/lib/zalo/oa-stickers";

export function ZaloOaStickerPanel({
  onPick,
  recent = [],
}: {
  onPick: (stickerId: string) => void;
  recent?: { id: string; url: string }[];
}) {
  return (
    <div className="max-h-52 overflow-y-auto border-t border-[#eef0f2] bg-white px-2 py-2">
      {recent.length ? (
        <div className="mb-2">
          <p className="mb-1 px-1 text-[11px] font-semibold text-zinc-500">
            Gần đây
          </p>
          <div className="grid grid-cols-6 gap-1">
            {recent.map((sticker) => (
              <button
                key={sticker.id}
                type="button"
                onClick={() => onPick(sticker.id)}
                className="grid aspect-square place-items-center rounded-lg hover:bg-[#f0f2f5]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sticker.url}
                  alt=""
                  className="h-10 w-10 object-contain"
                  referrerPolicy="no-referrer"
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {OA_STICKER_PACKS.map((pack) => (
        <div key={pack.id} className="mb-2">
          <p className="mb-1 px-1 text-[11px] font-semibold text-zinc-500">
            {pack.name}
          </p>
          <div className="grid grid-cols-6 gap-1">
            {pack.stickers.map((sticker) => (
              <button
                key={sticker.id}
                type="button"
                title={pack.name}
                onClick={() => onPick(sticker.id)}
                className="grid aspect-square place-items-center rounded-lg hover:bg-[#f0f2f5]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sticker.url}
                  alt=""
                  className="h-10 w-10 object-contain"
                  referrerPolicy="no-referrer"
                />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
