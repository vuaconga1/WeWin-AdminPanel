import { canSee } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const AdminAuthLogs = nextDynamic(
  () =>
    import("@/components/admin-auth-logs").then((m) => ({
      default: m.AdminAuthLogs,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải nhật ký…" /> },
);

export default async function AdminLogsPage() {
  const user = await requirePanelPage("/admin");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="admin">
      <AdminAuthLogs canViewAccounts={canSee(user, "accounts")} />
    </AdminShell>
  );
}
