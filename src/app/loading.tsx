import { PanelLoadingFallback } from "@/components/loading-fallback";

/** App Router segment loading UI — every soft/hard navigation into a page. */
export default function Loading() {
  return <PanelLoadingFallback variant="page" />;
}
