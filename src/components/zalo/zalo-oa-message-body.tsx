"use client";

import { useState } from "react";
import { FileText, ImagePlus, MapPin, Phone, X } from "lucide-react";
import {
  OA_REACT_LABEL,
  formatOaReactionNotice,
  parseReactions,
} from "@/lib/zalo/reactions";
import type { ZaloMessage } from "@/lib/zalo/mock-data";

function payloadUrl(msg: ZaloMessage): string | null {
  const url = msg.payload && typeof msg.payload.url === "string" ? msg.payload.url : null;
  return url || msg.mediaUrl || null;
}

function payloadThumb(msg: ZaloMessage): string | null {
  const thumb =
    msg.payload && typeof msg.payload.thumbnail === "string"
      ? msg.payload.thumbnail
      : null;
  return thumb || (msg.mediaType === "link" ? msg.mediaUrl || null : null);
}

function locationHref(msg: ZaloMessage): string | null {
  const lat = msg.payload?.latitude;
  const lng = msg.payload?.longitude;
  if (lat != null && lng != null && `${lat}` && `${lng}`) {
    return `https://maps.google.com/?q=${encodeURIComponent(`${lat},${lng}`)}`;
  }
  const location =
    msg.payload && typeof msg.payload.location === "string"
      ? msg.payload.location.trim()
      : "";
  if (location) {
    return `https://maps.google.com/?q=${encodeURIComponent(location)}`;
  }
  return null;
}

export function ZaloOaMessageBody({ msg }: { msg: ZaloMessage }) {
  const type = msg.mediaType || "";
  const reactions = parseReactions(msg.reactions);
  const [lightbox, setLightbox] = useState(false);
  const imageSrc =
    msg.mediaUrl && (type === "sticker" || type === "image" || type === "gif")
      ? msg.mediaUrl
      : null;
  const linkUrl = type === "link" ? payloadUrl(msg) : null;
  const mapsUrl = type === "location" ? locationHref(msg) : null;

  return (
    <>
      {msg.quotePreview ? (
        <p className="mb-1 rounded-lg bg-black/5 px-2 py-1 text-[11px] text-zinc-600">
          {msg.quotePreview}
        </p>
      ) : null}

      {imageSrc ? (
        <button
          type="button"
          onClick={() => setLightbox(true)}
          className="block"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt={msg.text || type}
            className={`rounded-lg object-contain ${
              type === "sticker" ? "max-h-32 max-w-[8rem]" : "max-h-56 max-w-full"
            }`}
            referrerPolicy="no-referrer"
          />
        </button>
      ) : type === "image" || type === "gif" ? (
        <p className="inline-flex items-center gap-1 text-[13px] text-zinc-600">
          <ImagePlus className="h-3.5 w-3.5" aria-hidden />
          {msg.text || "[Ảnh]"}
        </p>
      ) : type === "voice" && msg.mediaUrl ? (
        <audio controls src={msg.mediaUrl} className="max-w-full" preload="none" />
      ) : type === "video" && msg.mediaUrl ? (
        <video
          controls
          src={msg.mediaUrl}
          className="max-h-56 max-w-full rounded-lg"
          preload="metadata"
        />
      ) : type === "file" ? (
        <a
          href={msg.mediaUrl || undefined}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 rounded-lg bg-black/5 px-2 py-1.5 text-[13px]"
        >
          <FileText className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {msg.mediaName || msg.text || "File"}
            </span>
            {msg.mediaSize ? (
              <span className="text-[11px] text-zinc-500">
                {(msg.mediaSize / 1024).toFixed(0)} KB
              </span>
            ) : null}
          </span>
        </a>
      ) : type === "link" ? (
        <a
          href={linkUrl || undefined}
          target="_blank"
          rel="noreferrer"
          className="block overflow-hidden rounded-lg bg-black/5"
        >
          {payloadThumb(msg) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={payloadThumb(msg) || ""}
              alt=""
              className="max-h-32 w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="block px-2 py-1.5 text-[13px] text-[var(--zd-blue)]">
            {msg.text || linkUrl || "Liên kết"}
          </span>
        </a>
      ) : type === "location" ? (
        mapsUrl ? (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[13px] text-[var(--zd-blue)]"
          >
            <MapPin className="h-3.5 w-3.5" aria-hidden />
            {msg.text}
          </a>
        ) : (
          <p className="inline-flex items-center gap-1 text-[13px]">
            <MapPin className="h-3.5 w-3.5" aria-hidden />
            {msg.text}
          </p>
        )
      ) : type === "business_card" ? (
        <p className="inline-flex items-center gap-1 text-[13px]">
          <Phone className="h-3.5 w-3.5" aria-hidden />
          {typeof msg.payload?.description === "string" && msg.payload.description
            ? msg.payload.description
            : msg.text}
        </p>
      ) : type === "template" ? (
        <div className="text-[13px]">
          <p className="font-medium">{msg.text}</p>
          {typeof msg.payload?.subtitle === "string" ? (
            <p className="mt-0.5 text-zinc-600">{msg.payload.subtitle}</p>
          ) : null}
        </div>
      ) : (
        <p className="whitespace-pre-wrap leading-relaxed">
          {formatOaReactionNotice(msg.text) || msg.text}
        </p>
      )}

      {msg.mediaUrl &&
      msg.text &&
      msg.text !== "[Ảnh]" &&
      msg.text !== "[GIF]" &&
      type !== "sticker" &&
      type !== "file" &&
      type !== "link" ? (
        <p className="mt-1 text-[12px] text-zinc-600">{msg.text}</p>
      ) : null}

      {reactions.length ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {reactions.map((r) => (
            <span
              key={`${r.from}-${r.icon}`}
              className="rounded-full bg-white/80 px-1.5 text-[11px]"
            >
              {OA_REACT_LABEL[r.icon] || r.icon}
            </span>
          ))}
        </div>
      ) : null}

      {lightbox && imageSrc ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
          onClick={() => setLightbox(false)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full bg-white/90"
            aria-label="Đóng"
            onClick={() => setLightbox(false)}
          >
            <X className="h-4 w-4" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt={msg.text || type}
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}
    </>
  );
}
