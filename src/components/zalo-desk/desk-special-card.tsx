"use client";

import { Contact, CreditCard, MapPin, Smile } from "lucide-react";
import type { DeskMessageMeta, DeskQuoteMeta } from "@/lib/zalo-desk/message-meta";
import { stickerCdnUrl } from "@/lib/zalo-desk/sticker-url";

const CARD_TYPES = new Set(["ecard", "location", "doodle", "contact", "bank", "webcontent", "oa"]);

export function isDeskCardType(mediaType: string | null | undefined): boolean {
  return Boolean(mediaType && CARD_TYPES.has(mediaType));
}

export function DeskQuoteBanner({ quote }: { quote: DeskQuoteMeta }) {
  return (
    <div className="mb-1.5 max-w-full border-l-2 border-[#005ae0] pl-2">
      <p className="truncate text-[12px] font-medium text-[#005ae0]">
        {quote.fromName || "Tin nhắn"}
      </p>
      <p className="line-clamp-2 text-[12px] text-[#52647c]">{quote.body}</p>
    </div>
  );
}

type CardProps = {
  mediaType: string;
  mediaUrl: string | null;
  thumbUrl: string | null;
  body: string;
  meta?: DeskMessageMeta | null;
  inbound: boolean;
  canSend: boolean;
  busy?: boolean;
  onSendSticker?: (sticker: { id: number; cateId: number; type: number }) => void;
  onPreview?: (url: string, title: string) => void;
};

export function DeskSpecialCard({
  mediaType,
  mediaUrl,
  thumbUrl,
  body,
  meta,
  inbound,
  canSend,
  busy,
  onSendSticker,
  onPreview,
}: CardProps) {
  if (mediaType === "ecard") {
    const ecard = meta?.ecard;
    const image = mediaUrl || thumbUrl;
    const title = ecard?.title || (ecard?.kind === "birthday" ? "Sinh nhật" : "Thiệp Zalo");
    const description = ecard?.description || body;
    const stickerId = ecard?.stickerId;
    const cta = ecard?.kind === "friend" ? "Gửi lời chào" : "Gửi lời chúc";
    return (
      <div className="w-[min(100%,260px)] overflow-hidden rounded-xl border border-[#dce1e6] bg-white">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={title}
            className="h-[140px] w-full object-cover"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
        ) : (
          <div className="grid h-[88px] place-items-center bg-[#fff4d6] text-[28px]">
            {ecard?.kind === "birthday" ? "🎂" : "💌"}
          </div>
        )}
        <div className="px-3 py-2.5">
          <p className="text-[13px] font-semibold text-[#081c36]">{title}</p>
          {description ? (
            <p className="mt-0.5 text-[13px] text-[#52647c]">{description}</p>
          ) : null}
          {inbound && canSend && stickerId ? (
            <button
              type="button"
              disabled={busy}
              className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#005ae0] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
              onClick={() =>
                onSendSticker?.({
                  id: stickerId,
                  cateId: ecard?.cateId ?? 0,
                  type: ecard?.stickerType ?? 0,
                })
              }
            >
              <Smile className="h-3.5 w-3.5" />
              {cta}
            </button>
          ) : stickerId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={stickerCdnUrl(stickerId)}
              alt=""
              className="mt-2 h-12 w-12 object-contain"
              referrerPolicy="no-referrer"
            />
          ) : null}
        </div>
      </div>
    );
  }

  if (mediaType === "doodle") {
    const image = mediaUrl || thumbUrl;
    if (!image) {
      return <p className="text-[13px] text-[#52647c]">Hình vẽ</p>;
    }
    return (
      <button
        type="button"
        className="block max-w-full text-left"
        onClick={() => onPreview?.(image, "Hình vẽ")}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image}
          alt="Hình vẽ"
          className="max-h-[320px] max-w-full rounded-[10px] object-contain"
          referrerPolicy="no-referrer"
          loading="lazy"
        />
      </button>
    );
  }

  if (mediaType === "location") {
    const location = meta?.location;
    const address = location?.address || body || "Vị trí";
    const coords =
      location?.lat != null && location?.lng != null
        ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`
        : null;
    return (
      <div className="flex min-w-[200px] max-w-[260px] items-start gap-2.5 rounded-xl border border-[#dce1e6] bg-white px-3 py-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#f0f2f5] text-[#005ae0]">
          <MapPin className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-[#081c36]">{address}</p>
          {coords ? <p className="text-[11px] text-zinc-500">{coords}</p> : null}
        </div>
      </div>
    );
  }

  if (mediaType === "contact") {
    const contact = meta?.contact;
    return (
      <div className="flex min-w-[200px] max-w-[260px] items-center gap-2.5 rounded-xl border border-[#dce1e6] bg-white px-3 py-2.5">
        {mediaUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={mediaUrl}
            alt=""
            className="h-10 w-10 rounded-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f0f2f5] text-[#005ae0]">
            <Contact className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-[#081c36]">
            {contact?.name || body || "Danh thiếp"}
          </p>
          {contact?.phone ? (
            <p className="text-[12px] text-zinc-500">{contact.phone}</p>
          ) : null}
        </div>
      </div>
    );
  }

  if (mediaType === "bank") {
    const bank = meta?.bank;
    return (
      <div className="flex min-w-[200px] max-w-[260px] items-start gap-2.5 rounded-xl border border-[#dce1e6] bg-white px-3 py-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#f0f2f5] text-[#005ae0]">
          <CreditCard className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-[#081c36]">
            {bank?.bankName || "Thẻ ngân hàng"}
          </p>
          {bank?.accountNumber ? (
            <p className="font-mono text-[13px] text-[#081c36]">{bank.accountNumber}</p>
          ) : null}
          {bank?.accountName ? (
            <p className="text-[12px] text-zinc-500">{bank.accountName}</p>
          ) : null}
        </div>
      </div>
    );
  }

  if (mediaType === "oa" && meta?.oa?.items.length) {
    return (
      <div className="flex w-[min(100%,280px)] flex-col gap-2">
        {meta.oa.items.map((item, index) => (
          <a
            key={`${item.title}:${index}`}
            href={item.href || undefined}
            target={item.href ? "_blank" : undefined}
            rel="noreferrer"
            className="overflow-hidden rounded-xl border border-[#dce1e6] bg-white"
          >
            {item.thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={item.thumb}
                alt=""
                className="h-[110px] w-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : null}
            <div className="px-3 py-2">
              <p className="text-[13px] font-medium text-[#081c36]">{item.title}</p>
              {item.description ? (
                <p className="mt-0.5 line-clamp-2 text-[12px] text-[#52647c]">{item.description}</p>
              ) : null}
            </div>
          </a>
        ))}
      </div>
    );
  }

  const image = thumbUrl || mediaUrl;
  return (
    <a
      href={mediaUrl || undefined}
      target={mediaUrl ? "_blank" : undefined}
      rel="noreferrer"
      className="block w-[min(100%,260px)] overflow-hidden rounded-xl border border-[#dce1e6] bg-white"
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          className="h-[110px] w-full object-cover"
          referrerPolicy="no-referrer"
        />
      ) : null}
      <div className="px-3 py-2">
        <p className="text-[13px] font-medium text-[#081c36]">{body || "Nội dung web"}</p>
      </div>
    </a>
  );
}
