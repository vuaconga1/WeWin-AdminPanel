import { canSee } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requireAdminPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const AdminAccounts = nextDynamic(
  () =>
    import("@/components/admin-accounts").then((m) => ({
      default: m.AdminAccounts,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải tài khoản…" /> },
);

export default async function AdminAccountsPage() {
  const user = await requireAdminPage("/admin/accounts");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="admin-accounts">
      <AdminAccounts currentUserId={user.id} canViewLogs={canSee(user, "logs")} />
    </AdminShell>
  );
}
