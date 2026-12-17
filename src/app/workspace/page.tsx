import nextDynamic from "next/dynamic";
import { tabsFor } from "@/lib/page-access";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const WorkspaceApp = nextDynamic(
  () =>
    import("@/components/workspace/workspace-app").then((m) => ({
      default: m.WorkspaceApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Workspace…" /> },
);

export default async function WorkspacePage() {
  const user = await requirePanelPage("/workspace");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="workspace">
      <WorkspaceApp allowed={tabsFor(user, "workspace")} writes={user.writes?.filter(key => key.startsWith("workspace.")) ?? []} />
    </AdminShell>
  );
}
