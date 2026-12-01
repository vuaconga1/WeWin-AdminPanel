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
      <WorkspaceApp />
    </AdminShell>
  );
}
