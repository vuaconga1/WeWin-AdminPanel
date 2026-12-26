import { Suspense } from "react";
import { tabsFor } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { usesLegalContext } from "@/lib/contracts/legal-context";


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
  const allowed = tabsFor(user, "contracts");

  return (
    <AdminShell user={user} products={products} active="contracts">
      <Suspense fallback={<PanelLoadingFallback label="Đang tải Contracts…" />}>
        <ContractsApp
          key={user.id}
          allowed={allowed}
          legalContext={usesLegalContext(user)}
          legalReady={allowed.includes("legal") && !!process.env.ANTHROPIC_API_KEY?.trim()}
        />
      </Suspense>
    </AdminShell>
  );
}
