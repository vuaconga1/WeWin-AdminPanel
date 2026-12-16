"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Loader2, Play, X } from "lucide-react";
import { zaloBrowserPhotoUrl } from "@/lib/zalo-desk/photo-url";

const JXL_FILE = /\.jxl(?:[?#]|$)/i;

export type LightboxItem = {
  url: string;
  title?: string;
  kind: "image" | "video";
};
export type MediaPreview = { items: LightboxItem[]; index: number };

// Share a decoded photo between the thread, the sidebar and the open viewer.
// Release it as soon as the last view goes away.
type Listener = (src: string | null) => void;
const photos = new Map<string, { src?: string | null; listeners: Set<Listener> }>();
let decoder: Worker | undefined;

function subscribePhoto(url: string, listener: Listener) {
  if (!decoder) {
    decoder = new Worker(new URL("./jxl.worker.ts", import.meta.url));
    decoder.onmessage = ({ data }: MessageEvent<{ url: string; blob: Blob | null }>) => {
      const photo = photos.get(data.url);
      if (!photo || photo.src !== undefined) return;
      photo.src = data.blob ? URL.createObjectURL(data.blob) : null;
      photo.listeners.forEach(notify => notify(photo.src ?? null));
    };
    decoder.onerror = () => {
      for (const photo of photos.values()) {
        if (photo.src === undefined) photo.listeners.forEach(notify => notify(null));
      }
      decoder?.terminate();
      decoder = undefined;
    };
  }
  if (!photos.has(url)) {
    photos.set(url, { listeners: new Set() });
    decoder.postMessage(url);
  }
  const photo = photos.get(url)!;
  photo.listeners.add(listener);
  if (photo.src !== undefined) listener(photo.src);
  return () => {
    photo.listeners.delete(listener);
    if (photo.listeners.size) return;
    if (photo.src) URL.revokeObjectURL(photo.src);
    photos.delete(url);
    if (!photos.size) {
      decoder?.terminate();
      decoder = undefined;
    }
  };
}

export function DeskImage({ src, alt, className, onError, loading }: {
  src: string;
  alt: string;
  className: string;
  onError?: () => void;
  loading?: "lazy" | "eager";
}) {
  const [failed, setFailed] = useState<string>();
  const [decoded, setDecoded] = useState<{ url: string; src: string | null }>();
  const jpeg = zaloBrowserPhotoUrl(src);
  const jxl = JXL_FILE.test(src);
  // Never assign a .jxl URL to <img>. Firefox blocks image/jxl (ORB) and logs a 404.
  const direct = jpeg ?? (jxl ? null : src);
  const directFailed = failed === src;
  const decoding = jxl && (!direct || directFailed);
  useEffect(() => {
    if (!decoding) return;
    return subscribePhoto(src, value => setDecoded({ url: src, src: value }));
  }, [src, decoding]);
  const image = !directFailed && direct
    ? direct
    : decoding && decoded?.url === src
      ? decoded.src
      : null;
  if (!image) {
    return decoding && decoded?.url !== src
      ? <Loader2 className="m-auto h-5 w-5 animate-spin" aria-label="Đang mở ảnh" />
      : <span className="text-xs">Ảnh không khả dụng</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={image} alt={alt} className={className} loading={loading} referrerPolicy="no-referrer"
      onError={() => {
        setFailed(src);
        if (direct && image === direct && jxl) return;
        onError?.();
      }} />
  );
}

type GridItem = { url: string | null; thumbUrl?: string | null; mediaType: string };

export function DeskMediaGrid({ items, onPreview, compact }: {
  items: GridItem[];
  onPreview: (preview: MediaPreview) => void;
  compact?: boolean;
}) {
  const gallery: (LightboxItem & { thumb?: string | null })[] = [];
  for (const item of items) {
    const video = item.mediaType === "video";
    const url = item.url || (!video && item.thumbUrl);
    if (!url || !/^https?:\/\//i.test(url)) continue;
    gallery.push({ url, kind: video ? "video" : "image", thumb: item.thumbUrl });
  }
  return (
    <div className={compact ? "grid grid-cols-4 gap-1" : "grid grid-cols-3 gap-1.5"}>
      {gallery.slice(0, compact ? 8 : undefined).map(({ url, kind, thumb }, index) => {
        const video = kind === "video";
        return (
          <button key={url} type="button" title={video ? "Xem video" : "Xem ảnh"}
            className="relative grid aspect-square place-items-center overflow-hidden rounded-md bg-[#f0f2f5]"
            onClick={() => onPreview({ items: gallery, index })}>
            {video && (!thumb || thumb === url) ? (
              <video src={url} muted preload="metadata" className="h-full w-full object-cover" />
            ) : (
              <DeskImage src={thumb || url} alt="" className="h-full w-full object-cover" loading="lazy" />
            )}
            {video && <Play className="absolute h-6 w-6 rounded-full bg-black/60 p-1 text-white" />}
          </button>
        );
      })}
    </div>
  );
}

function DownloadMedia({ item }: { item: LightboxItem }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setBusy(true);
    try {
      // Cross-origin CDN links ignore the HTML download attribute.
      // Prefer the JPEG sibling so a saved Zalo photo opens without a JXL decoder.
      const source = zaloBrowserPhotoUrl(item.url) ?? item.url;
      const response = await fetch(source, {
        credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) throw new Error("DOWNLOAD_FAILED");
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const extension = new URL(source).pathname.match(/\.(jxl|jpe?g|webp|png|gif|avif|mp4|mov|webm|m4v)$/i)?.[1]
        || blob.type.match(/^(?:image|video)\/(jpeg|webp|png|gif|avif|jxl|mp4|webm)$/)?.[1]
        || (item.kind === "video" ? "mp4" : "jpg");
      link.download = `Zalo-${Date.now()}.${extension}`;
      link.href = href;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return failed ? (
    <a href={item.url} download target="_blank" rel="noreferrer" className="text-sm underline">Tải từ Zalo</a>
  ) : (
    <button type="button" disabled={busy} onClick={download} title="Tải về"
      className="flex h-10 items-center gap-2 rounded-full bg-white/10 px-4 text-sm hover:bg-white/20">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      Tải về
    </button>
  );
}

export function MediaLightbox({ items, index, onClose, onIndexChange }: MediaPreview & {
  onClose: () => void;
  onIndexChange: (next: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [brokenVideo, setBrokenVideo] = useState<string>();
  const item = items[index];
  const move = (offset: number) => onIndexChange((index + offset + items.length) % items.length);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const control = "grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20";
  return (
    <dialog ref={dialog} aria-label="Xem trước" onCancel={onClose}
      className="fixed inset-0 m-auto h-dvh max-h-none w-screen max-w-none bg-transparent text-white backdrop:bg-black/85"
      onKeyDown={e => {
        if (e.target instanceof HTMLVideoElement || items.length < 2) return;
        if (e.key === "ArrowLeft") move(-1);
        if (e.key === "ArrowRight") move(1);
      }}>
      <div className="flex h-full items-center justify-center p-4" onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}>
        <div className="absolute right-4 top-3 z-10 flex items-center gap-3">
          <DownloadMedia key={item.url} item={item} />
          <button className={control} type="button" title="Đóng" onClick={onClose}><X size={20} /></button>
        </div>
        {items.length > 1 && <>
          <button type="button" title="Trước" className={control + " absolute left-3 z-10"} onClick={() => move(-1)}><ChevronLeft /></button>
          <button type="button" title="Sau" className={control + " absolute right-3 z-10"} onClick={() => move(1)}><ChevronRight /></button>
        </>}
        <div className="max-w-[min(1200px,92vw)] text-center">
          {item.kind === "video" ? brokenVideo === item.url ? (
            <p>Không thể phát video này. Liên kết có thể đã hết hạn hoặc định dạng chưa được hỗ trợ.</p>
          ) : (
            <video key={item.url} src={item.url} controls autoPlay playsInline
              onError={() => setBrokenVideo(item.url)} className="mx-auto max-h-[78dvh] max-w-full rounded-lg bg-black" />
          ) : (
            <DeskImage key={item.url} src={item.url} alt={item.title || "Ảnh"}
              className="mx-auto max-h-[78dvh] max-w-full rounded-lg object-contain" />
          )}
          <div className="mt-2 flex justify-center gap-2 text-sm text-white/80">
            {item.title && <span className="truncate">{item.title}</span>}
            {items.length > 1 && <span>{index + 1}/{items.length}</span>}
          </div>
        </div>
      </div>
    </dialog>
  );
}
