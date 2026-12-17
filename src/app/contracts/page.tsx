import { tabsFor } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";


export const dynamic = "force-dynamic";

const ContractsApp = nextDynamic(
  () =>
    import("@/components/contracts/contracts-app").then((m) => ({
      default: m.ContractsApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Contracts…" /> },
);

export default async function ContractsPage() {
  const user = await requirePanelPage("/contracts");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="contracts">
      <ContractsApp allowed={tabsFor(user, "contracts")} />
    </AdminShell>
  );
}
