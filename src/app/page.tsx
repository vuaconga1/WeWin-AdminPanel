import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { HubHome } from "@/components/hub-home";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canViewSalePipeline, isAccountantRole } from "@/lib/session";
import { isTeachingRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requirePanelPage("/");
  const products = listProducts();
  const salePipelineOnly = isAccountantRole(user.role);
  return (
    <AdminShell user={user} products={products} active="home">
      <Suspense fallback={<PanelLoadingFallback />}>
        <HubHome
          canViewSalePipeline={canViewSalePipeline(user.role)}
          salePipelineOnly={salePipelineOnly}
          teachingOnly={isTeachingRole(user.role)}
        />
      </Suspense>
    </AdminShell>
  );
}
