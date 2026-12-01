import { AdminAccounts } from "@/components/admin-accounts";
import { AdminShell } from "@/components/admin-shell";
import { listProducts } from "@/lib/products";
import { requireAdminPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function AdminAccountsPage() {
  const user = await requireAdminPage("/admin/accounts");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="admin-accounts">
      <AdminAccounts currentUserId={user.id} />
    </AdminShell>
  );
}
