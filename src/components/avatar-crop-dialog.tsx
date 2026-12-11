"use client";

import { useEffect, useRef, useState } from "react";
import { Globe, Minus, Plus, X } from "lucide-react";

const VIEWPORT = 320;
const OUTPUT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.05;

type Props = {
  open: boolean;
  imageUrl: string | null;
  busy?: boolean;
  error?: string | null;
  title?: string;
  hint?: string;
  onClose: () => void;
  onSave: (file: File) => void | Promise<void>;
};

type Size = { w: number; h: number };

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function maxOffset(img: Size, zoom: number) {
  const base = VIEWPORT / Math.min(img.w, img.h);
  const scale = base * zoom;
  const scaledW = img.w * scale;
  const scaledH = img.h * scale;
  return {
    x: Math.max(0, (scaledW - VIEWPORT) / 2),
    y: Math.max(0, (scaledH - VIEWPORT) / 2),
  };
}

export function AvatarCropDialog({
  open,
  imageUrl,
  busy = false,
  error = null,
  title = "Chọn ảnh đại diện",
  hint = "Ảnh đại diện hiển thị trong panel WeWIN.",
  onClose,
  onSave,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [imgSize, setImgSize] = useState<Size | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number; ox: number; oy: number } | null>(
    null,
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setImgSize(null);
      setLocalError(null);
      setSaving(false);
    } else if (el.open) {
      el.close();
    }
  }, [open, imageUrl]);

  function onImgLoad() {
    const img = imgRef.current;
    if (!img) return;
    setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }

  function setZoomClamped(next: number) {
    if (!imgSize) return;
    const z = clamp(next, MIN_ZOOM, MAX_ZOOM);
    const max = maxOffset(imgSize, z);
    setZoom(z);
    setOffset((prev) => ({
      x: clamp(prev.x, -max.x, max.x),
      y: clamp(prev.y, -max.y, max.y),
    }));
  }

  function onPointerDown(e: React.PointerEvent) {
    if (busy || saving || !imgSize) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragOrigin.current = {
      x: e.clientX,
      y: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!dragging || !dragOrigin.current || !imgSize) return;
    const max = maxOffset(imgSize, zoom);
    const dx = e.clientX - dragOrigin.current.x;
    const dy = e.clientY - dragOrigin.current.y;
    setOffset({
      x: clamp(dragOrigin.current.ox + dx, -max.x, max.x),
      y: clamp(dragOrigin.current.oy + dy, -max.y, max.y),
    });
  }

  function onPointerUp(e: React.PointerEvent) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    dragOrigin.current = null;
  }

  async function handleSave() {
    if (!imageUrl || !imgSize || busy || saving) return;
    const img = imgRef.current;
    if (!img) return;

    setLocalError(null);
    setSaving(true);
    try {
      const base = VIEWPORT / Math.min(imgSize.w, imgSize.h);
      const scale = base * zoom;
      const left = (VIEWPORT - imgSize.w * scale) / 2 + offset.x;
      const top = (VIEWPORT - imgSize.h * scale) / 2 + offset.y;
      const sx = (0 - left) / scale;
      const sy = (0 - top) / scale;
      const sw = VIEWPORT / scale;
      const sh = VIEWPORT / scale;

      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("CANVAS");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.92),
      );
      if (!blob) throw new Error("BLOB");
      if (blob.size > 1024 * 1024) {
        setLocalError("Ảnh sau căn chỉnh vẫn quá lớn. Thu nhỏ zoom và thử lại.");
        return;
      }
      const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
      await onSave(file);
    } catch {
      setLocalError("Không xử lý được ảnh. Thử chọn ảnh khác.");
    } finally {
      setSaving(false);
    }
  }

  function handleClose() {
    if (busy || saving) return;
    onClose();
  }

  const scaleCss =
    imgSize != null
      ? (VIEWPORT / Math.min(imgSize.w, imgSize.h)) * zoom
      : 1;
  const imgStyle =
    imgSize != null
      ? {
          width: imgSize.w * scaleCss,
          height: imgSize.h * scaleCss,
          transform: `translate(${
            (VIEWPORT - imgSize.w * scaleCss) / 2 + offset.x
          }px, ${(VIEWPORT - imgSize.h * scaleCss) / 2 + offset.y}px)`,
        }
      : undefined;

  const showError = localError || error;
  const blocked = busy || saving;

  return (
    <dialog
      ref={dialogRef}
      className="w-[min(100%,440px)] rounded-2xl border border-wewin-border bg-white p-0 shadow-xl backdrop:bg-wewin-navy/45"
      onClose={handleClose}
      onCancel={(e) => {
        if (blocked) e.preventDefault();
      }}
    >
      <div className="relative border-b border-wewin-border/80 px-5 py-4">
        <h3 className="text-center text-lg font-bold text-wewin-navy">
          {title}
        </h3>
        <button
          type="button"
          disabled={blocked}
          onClick={handleClose}
          className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-zinc-100 text-zinc-600 hover:bg-zinc-200 disabled:opacity-40"
          aria-label="Đóng"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="px-5 py-5">
        <div
          className={`relative mx-auto overflow-hidden rounded-lg bg-zinc-900 ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          style={{ width: VIEWPORT, height: VIEWPORT, maxWidth: "100%" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local object URL for crop preview
            <img
              ref={imgRef}
              src={imageUrl}
              alt=""
              draggable={false}
              onLoad={onImgLoad}
              className="absolute left-0 top-0 max-w-none select-none"
              style={imgStyle}
            />
          ) : null}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle closest-side, transparent 69%, rgba(0,0,0,0.55) 70%)",
            }}
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-[8%] rounded-full border-2 border-white/80 shadow-[0_0_0_1px_rgba(0,0,0,0.15)]"
            aria-hidden
          />
        </div>

        <div className="mx-auto mt-5 flex max-w-[320px] items-center gap-3">
          <button
            type="button"
            disabled={blocked || zoom <= MIN_ZOOM}
            onClick={() => setZoomClamped(zoom - ZOOM_STEP)}
            className="grid h-8 w-8 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 disabled:opacity-30"
            aria-label="Thu nhỏ"
          >
            <Minus className="h-4 w-4" aria-hidden />
          </button>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={ZOOM_STEP}
            value={zoom}
            disabled={blocked || !imgSize}
            onChange={(e) => setZoomClamped(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-zinc-200 accent-wewin-accent-blue disabled:opacity-40"
            aria-label="Phóng to ảnh"
          />
          <button
            type="button"
            disabled={blocked || zoom >= MAX_ZOOM}
            onClick={() => setZoomClamped(zoom + ZOOM_STEP)}
            className="grid h-8 w-8 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 disabled:opacity-30"
            aria-label="Phóng to"
          >
            <Plus className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <p className="mt-4 flex items-start gap-2 text-sm text-zinc-600">
          <Globe className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
          <span>{hint}</span>
        </p>

        {showError ? (
          <p className="mt-3 text-sm text-rose-700" role="alert">
            {showError}
          </p>
        ) : null}
      </div>

      <div className="flex justify-end gap-2 border-t border-wewin-border/80 px-5 py-4">
        <button
          type="button"
          disabled={blocked}
          onClick={handleClose}
          className="rounded-lg px-4 py-2 text-sm font-semibold text-wewin-accent-blue hover:bg-wewin-accent-blue-bg disabled:opacity-40"
        >
          Hủy
        </button>
        <button
          type="button"
          disabled={blocked || !imgSize}
          onClick={() => void handleSave()}
          className="rounded-lg bg-wewin-accent-blue px-5 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
        >
          {saving || busy ? "Đang lưu…" : "Lưu"}
        </button>
      </div>
    </dialog>
  );
}
