"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { AvatarCropDialog } from "@/components/avatar-crop-dialog";

const ERROR_MAP: Record<string, string> = {
  AVATAR_REQUIRED: "Vui lòng chọn ảnh đại diện.",
  AVATAR_TOO_LARGE: "Ảnh đại diện tối đa 1MB.",
  AVATAR_TYPE_INVALID: "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
  LOGIN_REQUIRED: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  FORBIDDEN_ROLE: "Tài khoản không được phép đổi ảnh đại diện.",
  NOT_FOUND: "Không tìm thấy tài khoản.",
  INVALID_INPUT: "Dữ liệu không hợp lệ.",
  SERVER_ERROR: "Không cập nhật được ảnh đại diện. Thử lại sau.",
};

const META_TTL_MS = 5 * 60 * 1000;

type MetaCache = {
  updatedAt: string | null;
  freshUntil: number;
};

/** Survives soft-nav remounts of AdminShell (each page owns its own shell). */
let metaCache: MetaCache | null = null;
let metaInflight: Promise<string | null> | null = null;

function avatarSrcFromUpdatedAt(updatedAt: string | null): string | null {
  return updatedAt
    ? `/api/account/avatar?v=${encodeURIComponent(updatedAt)}`
    : null;
}

function rememberMeta(updatedAt: string | null): string | null {
  metaCache = {
    updatedAt,
    freshUntil: Date.now() + META_TTL_MS,
  };
  return updatedAt;
}

async function loadAvatarMeta(force = false): Promise<string | null> {
  if (!force && metaCache && Date.now() < metaCache.freshUntil) {
    return metaCache.updatedAt;
  }
  if (!force && metaInflight) return metaInflight;

  const promise = (async () => {
    const res = await fetch("/api/account/avatar?meta=1", {
      cache: "no-store",
    });
    if (!res.ok) throw new Error("AVATAR_META_FAILED");
    const body = (await res.json().catch(() => null)) as {
      avatarUpdatedAt?: string | null;
    } | null;
    return rememberMeta(body?.avatarUpdatedAt ?? null);
  })().finally(() => {
    if (metaInflight === promise) metaInflight = null;
  });

  metaInflight = promise;
  return promise;
}

type Props = {
  initials: string;
  changeLabel: string;
  compact?: boolean;
};

export function SidebarAvatar({ initials, changeLabel, compact }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState<string | null>(() =>
    avatarSrcFromUpdatedAt(metaCache?.updatedAt ?? null),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadExisting(force = false) {
      try {
        const v = await loadAvatarMeta(force);
        if (cancelled) return;
        setSrc(avatarSrcFromUpdatedAt(v));
      } catch {
        /* keep initials */
      }
    }

    function onAvatarUpdated(e: Event) {
      const detail = (e as CustomEvent<{ avatarUpdatedAt?: string }>).detail;
      if (detail?.avatarUpdatedAt) {
        rememberMeta(detail.avatarUpdatedAt);
        setSrc(avatarSrcFromUpdatedAt(detail.avatarUpdatedAt));
        return;
      }
      void loadExisting(true);
    }

    void loadExisting(false);
    window.addEventListener("wewin-avatar-updated", onAvatarUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("wewin-avatar-updated", onAvatarUpdated);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (cropUrl) URL.revokeObjectURL(cropUrl);
    };
  }, [cropUrl]);

  function openPicker() {
    if (busy) return;
    setError(null);
    inputRef.current?.click();
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;

    if (cropUrl) URL.revokeObjectURL(cropUrl);
    const url = URL.createObjectURL(file);
    setCropUrl(url);
    setCropError(null);
    setCropOpen(true);
  }

  function closeCrop() {
    if (busy) return;
    setCropOpen(false);
    setCropError(null);
    if (cropUrl) {
      URL.revokeObjectURL(cropUrl);
      setCropUrl(null);
    }
  }

  async function saveCropped(file: File) {
    setBusy(true);
    setCropError(null);
    setError(null);
    try {
      const body = new FormData();
      body.append("avatar", file);
      const res = await fetch("/api/account/avatar", {
        method: "POST",
        body,
      });
      const json = (await res.json().catch(() => null)) as {
        code?: string;
        message?: string;
        avatarUpdatedAt?: string;
      } | null;

      if (!res.ok) {
        const code = json?.code || "SERVER_ERROR";
        setCropError(ERROR_MAP[code] || json?.message || ERROR_MAP.SERVER_ERROR);
        return;
      }

      const v = json?.avatarUpdatedAt || String(Date.now());
      rememberMeta(v);
      setSrc(avatarSrcFromUpdatedAt(v));
      window.dispatchEvent(
        new CustomEvent("wewin-avatar-updated", {
          detail: { avatarUpdatedAt: v },
        }),
      );
      setCropOpen(false);
      if (cropUrl) {
        URL.revokeObjectURL(cropUrl);
        setCropUrl(null);
      }
    } catch {
      setCropError(ERROR_MAP.SERVER_ERROR);
    } finally {
      setBusy(false);
    }
  }

  const cameraClass = compact
    ? "h-5 w-5 -right-0.5 -bottom-0.5"
    : "h-6 w-6 -right-0.5 -bottom-0.5";

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={openPicker}
        disabled={busy}
        className="group relative grid h-11 w-11 place-items-center overflow-hidden rounded-full bg-wewin-navy text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wewin-gold disabled:opacity-70"
        title={changeLabel}
        aria-label={changeLabel}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- authenticated API avatar
          <img
            src={src}
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <span aria-hidden>{initials}</span>
        )}
        {busy ? (
          <span className="absolute inset-0 grid place-items-center bg-black/45">
            <Loader2 className="h-4 w-4 animate-spin text-white" aria-hidden />
          </span>
        ) : (
          <span className="absolute inset-0 grid place-items-center bg-black/0 transition group-hover:bg-black/35">
            <Camera
              className="h-4 w-4 text-white opacity-0 transition group-hover:opacity-100"
              aria-hidden
            />
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={openPicker}
        disabled={busy}
        className={`absolute ${cameraClass} grid place-items-center rounded-full border-2 border-white bg-wewin-navy text-white shadow-sm hover:bg-wewin-navy-hover disabled:opacity-70`}
        title={changeLabel}
        aria-label={changeLabel}
      >
        <Camera className="h-3 w-3" aria-hidden />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        tabIndex={-1}
        onChange={onFileChange}
      />
      {error ? (
        <p
          className="absolute left-0 top-full z-20 mt-1 w-44 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[10px] font-medium text-rose-700 shadow-sm"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <AvatarCropDialog
        open={cropOpen}
        imageUrl={cropUrl}
        busy={busy}
        error={cropError}
        onClose={closeCrop}
        onSave={saveCropped}
      />
    </div>
  );
}
