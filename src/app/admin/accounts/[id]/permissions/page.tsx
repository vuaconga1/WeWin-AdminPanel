import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { AccountPermissions } from "@/components/account-permissions";
import { loadPageAccount } from "@/lib/admin-users/page-permissions";
import { canWrite, effectiveAccess, pageGroups } from "@/lib/page-access";
import { listProducts } from "@/lib/products";
import { requireAdminPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function PermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireAdminPage(`/admin/accounts/${id}/permissions`);
  if (!canWrite(user, "accounts", "update")) redirect("/admin/accounts");
  const account = await loadPageAccount(id);
  if (!account) notFound();
  const updatedAt = account.updatedAt.toISOString();
  return (
    <AdminShell user={user} products={listProducts()} active="admin-accounts">
      <div className="mx-auto max-w-5xl space-y-5">
        <Link href="/admin/accounts" className="inline-flex text-sm font-semibold text-wewin-accent-blue hover:underline">
          ← Danh sách tài khoản
        </Link>
        <header className="rounded-2xl bg-wewin-navy p-6 text-white">
          <p className="text-xs font-bold uppercase tracking-widest text-wewin-gold">Phân quyền trang</p>
          <h1 className="mt-2 break-words text-2xl font-bold">{account.fullName || account.username}</h1>
          <p className="mt-1 break-words text-sm text-white/85">
            {account.email} · {account.role}{account.campus && " · " + account.campus}
          </p>
        </header>
        <AccountPermissions key={id + updatedAt} id={id} self={id === user.id} updatedAt={updatedAt}
          groups={pageGroups(account)} initial={effectiveAccess(account)} />
      </div>
    </AdminShell>
  );
}
