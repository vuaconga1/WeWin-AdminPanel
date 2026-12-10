/** Shared Suspense / next/dynamic placeholder for heavy panel chunks. */
export function PanelLoadingFallback({
  label = "Đang tải…",
}: {
  label?: string;
}) {
  return (
    <div className="rounded-2xl border border-wewin-border bg-white p-8 text-center text-sm text-zinc-500">
      {label}
    </div>
  );
}
