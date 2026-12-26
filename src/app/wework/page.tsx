import nextDynamic from "next/dynamic";
import { tabsFor } from "@/lib/page-access";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const WeworkApp = nextDynamic(
  () =>
    import("@/components/wework/wework-app").then((m) => ({
      default: m.WeworkApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Quản lý công việc…" /> },
);

export default async function WeworkPage() {
  const user = await requirePanelPage("/wework");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="wework">
      <WeworkApp
        allowed={tabsFor(user, "wework")}
        writes={user.writes?.filter((key) => key.startsWith("wework.")) ?? []}
      />
    </AdminShell>
  );
}
