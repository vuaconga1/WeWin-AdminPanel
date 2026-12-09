import type { ProductId } from "@/lib/products";

type Props = {
  productId: ProductId;
  productName: string;
  /** Null when product public origin is not configured. */
  publicSiteUrl: string | null;
  locale?: "vi" | "en";
  children: React.ReactNode;
};

/** Product admin body — history only (main-site iframe tab removed). */
export function ProductWorkspace({ children }: Props) {
  return <>{children}</>;
}
