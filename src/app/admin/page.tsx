import { AdminAuthLogs } from "@/components/admin-auth-logs";
import { AdminShell } from "@/components/admin-shell";
import { listProducts } from "@/lib/products";
import { requireAdminPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function AdminLogsPage() {
  const user = await requireAdminPage("/admin");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="admin">
      <AdminAuthLogs />
    </AdminShell>
  );
}
