import { canSee } from "@/lib/page-access";
import { isAdminRole } from "@/lib/roles";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const AdminAccounts = nextDynamic(
  () =>
    import("@/components/admin-accounts").then((m) => ({
      default: m.AdminAccounts,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải tài khoản…" /> },
);

export default async function AdminAccountsPage() {
  const user = await requirePanelPage("/admin/accounts");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="admin-accounts">
      <AdminAccounts currentUserId={user.id} canViewLogs={canSee(user, "logs")} canManage={isAdminRole(user.role)} />
    </AdminShell>
  );
}
