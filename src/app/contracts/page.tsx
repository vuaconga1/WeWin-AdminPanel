import { tabsFor } from "@/lib/page-access";
import { redirect } from "next/navigation";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import {
  canViewContracts,
  defaultHomePath,
} from "@/lib/session";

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
  if (!canViewContracts(user.role)) {
    const home = defaultHomePath(user.role);
    const sep = home.includes("?") ? "&" : "?";
    redirect(`${home}${sep}error=CONTRACTS_FORBIDDEN`);
  }
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="contracts">
      <ContractsApp allowed={tabsFor(user, "contracts")} />
    </AdminShell>
  );
}
