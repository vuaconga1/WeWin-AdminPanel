"use client";

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "?"
  );
}

export function ZaloAvatar({
  name,
  avatarUrl,
  sizeClass = "h-11 w-11",
  textClass = "text-xs",
}: {
  name: string;
  avatarUrl?: string | null;
  sizeClass?: string;
  textClass?: string;
}) {
  if (avatarUrl) {
    return (
      // Zalo CDN URLs — plain img avoids next/image remotePatterns churn.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-wewin-border/80`}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
      />
    );
  }
  return (
    <span
      className={`grid ${sizeClass} shrink-0 place-items-center rounded-full bg-wewin-navy ${textClass} font-bold text-white ring-1 ring-wewin-border/80`}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}
