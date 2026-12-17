import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { HubHome } from "@/components/hub-home";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canViewSalePipeline, isAccountantRole } from "@/lib/session";
import { isTeachingRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function HomePage({searchParams}: { searchParams: Promise<{tab?: string}> }) {
  const user = await requirePanelPage("/");
  if (isTeachingRole(user.role) && (await searchParams).tab === "working-schedule") redirect("/working-schedule");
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
