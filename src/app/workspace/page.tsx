import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { WorkspaceApp } from "@/components/workspace/workspace-app";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function WorkspacePage() {
  const user = await requirePanelPage("/workspace");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="workspace">
      <Suspense
        fallback={
          <div className="rounded-2xl border border-wewin-border bg-white p-8 text-center text-sm text-zinc-500">
            Đang tải…
          </div>
        }
      >
        <WorkspaceApp />
      </Suspense>
    </AdminShell>
  );
}
