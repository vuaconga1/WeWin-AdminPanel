import nextDynamic from "next/dynamic";
import { redirect } from "next/navigation";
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

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const user = await requirePanelPage("/workspace");
  const canViewTeams = user.role === "ADMIN" || user.role === "OFFICE";
  const { tab } = await searchParams;
  if (!canViewTeams && (Array.isArray(tab) ? tab.includes("teams") : tab === "teams")) {
    redirect("/workspace?tab=dashboard");
  }
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="workspace">
      <WorkspaceApp canViewTeams={canViewTeams} />
    </AdminShell>
  );
}
