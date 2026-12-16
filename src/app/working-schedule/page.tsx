import { AdminShell } from "@/components/admin-shell";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function WorkingSchedulePage() {
  const user = await requirePanelPage("/working-schedule");
  return (
    <AdminShell user={user} products={listProducts()} active="working-schedule">
      <h1 className="mb-4 text-2xl font-bold text-wewin-navy">Lịch làm việc</h1>
      <iframe src="/admin/working-schedule/view" title="Lịch làm việc WeWIN" className="h-[calc(100dvh-10rem)] min-h-96 w-full rounded-2xl border border-wewin-border" />
    </AdminShell>
  );
}
