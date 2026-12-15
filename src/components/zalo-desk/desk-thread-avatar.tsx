"use client";

import { ZaloAvatar } from "@/components/zalo/zalo-avatar";

/** Single avatar, or Zalo-like collage when group has no official image. */
export function DeskThreadAvatar({
  name,
  avatarUrl,
  memberAvatars,
  sizeClass = "h-12 w-12",
  textClass = "text-sm",
}: {
  name: string;
  avatarUrl?: string | null;
  memberAvatars?: string[];
  sizeClass?: string;
  textClass?: string;
}) {
  if (avatarUrl) {
    return (
      <ZaloAvatar
        name={name}
        avatarUrl={avatarUrl}
        sizeClass={sizeClass}
        textClass={textClass}
      />
    );
  }

  const faces = (memberAvatars || []).filter(Boolean).slice(0, 4);
  if (faces.length >= 2) {
    const grid =
      faces.length === 2
        ? "grid-cols-2 grid-rows-1"
        : faces.length === 3
          ? "grid-cols-2 grid-rows-2"
          : "grid-cols-2 grid-rows-2";
    return (
      <span
        className={`grid ${sizeClass} shrink-0 overflow-hidden rounded-full ring-1 ring-[#dfe3e8] ${grid}`}
        aria-hidden
      >
        {faces.map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${src}-${i}`}
            src={src}
            alt=""
            className={`h-full w-full object-cover ${
              faces.length === 3 && i === 0 ? "row-span-2" : ""
            }`}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
          />
        ))}
      </span>
    );
  }

  return (
    <ZaloAvatar
      name={name}
      avatarUrl={faces[0] || null}
      sizeClass={sizeClass}
      textClass={textClass}
    />
  );
}
