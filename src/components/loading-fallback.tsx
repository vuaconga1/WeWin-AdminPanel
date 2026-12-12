import { Loader2 } from "lucide-react";

type Props = {
  label?: string;
  /** `panel` = card inside shell; `page` = full-route / centered placeholder. */
  variant?: "panel" | "page";
};

/** Shared Suspense / next/dynamic / route loading placeholder. */
export function PanelLoadingFallback({
  label = "Đang tải…",
  variant = "panel",
}: Props) {
  const body = (
    <>
      <Loader2
        className="h-8 w-8 text-wewin-navy motion-safe:animate-spin"
        aria-hidden
      />
      <p className="mt-3 text-sm font-medium text-zinc-500">{label}</p>
    </>
  );

  if (variant === "page") {
    return (
      <div
        className="flex min-h-screen w-full flex-col items-center justify-center px-4"
        role="status"
        aria-live="polite"
        aria-label={label}
      >
        {body}
      </div>
    );
  }

  return (
    <div
      className="flex min-h-[12rem] flex-col items-center justify-center rounded-2xl border border-wewin-border bg-white px-6 py-10 text-center shadow-sm"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {body}
    </div>
  );
}
