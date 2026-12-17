import { canWrite, tabsFor } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

const TicketsApp = nextDynamic(
  () =>
    import("@/components/tickets/tickets-app").then((m) => ({
      default: m.TicketsApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Tickets…" /> },
);

export default async function TicketsPage() {
  const user = await requirePanelPage("/tickets");
  const products = listProducts();

  return (
    <AdminShell user={user} products={products} active="tickets">
      <TicketsApp
        allowed={tabsFor(user, "tickets")}
        canReport={canWrite(user, "tickets.bugs", "create")}
        canTriage={canWrite(user, "tickets.bugs", "update")}
        canPost={canWrite(user, "tickets.features", "create")}
        canEdit={canWrite(user, "tickets.features", "update")}
        canDelete={canWrite(user, "tickets.features", "delete")}
        reporterName={user.fullName || user.username}
      />
    </AdminShell>
  );
}
