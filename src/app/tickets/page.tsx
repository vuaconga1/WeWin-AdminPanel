import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { TicketsApp } from "@/components/tickets/tickets-app";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { isAdminRole } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const user = await requirePanelPage("/tickets");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="tickets">
      <Suspense
        fallback={
          <div className="rounded-2xl border border-wewin-border bg-white p-8 text-center text-sm text-zinc-500">
            Đang tải…
          </div>
        }
      >
        <TicketsApp
          isAdmin={isAdminRole(user.role)}
          reporterName={user.fullName || user.username}
          role={user.role}
        />
      </Suspense>
    </AdminShell>
  );
}
