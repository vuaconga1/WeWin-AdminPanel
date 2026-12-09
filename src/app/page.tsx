import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { HubHome } from "@/components/hub-home";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canViewSalePipeline, isAccountantRole } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requirePanelPage("/");
  const products = listProducts();
  const salePipelineOnly = isAccountantRole(user.role);
  return (
    <AdminShell user={user} products={products} active="home">
      <Suspense
        fallback={
          <div className="rounded-2xl border border-wewin-border bg-white p-8 text-center text-sm text-zinc-500">
            Đang tải…
          </div>
        }
      >
        <HubHome
          canViewSalePipeline={canViewSalePipeline(user.role)}
          salePipelineOnly={salePipelineOnly}
        />
      </Suspense>
    </AdminShell>
  );
}
