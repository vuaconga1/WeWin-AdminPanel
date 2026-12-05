import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { canViewAcademic } from "@/lib/academic-access";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

export default async function AcademicPage() {
  const user = await requirePanelPage("/academic");
  if (!canViewAcademic(user.role)) redirect("/");
  return (
    <AdminShell user={user} products={listProducts()} active="academic">
      <iframe
        src="/admin/academic/view"
        title="Bảng tra cứu học vụ WeWIN"
        className="h-[calc(100dvh-7rem)] min-h-96 w-full rounded-2xl border border-wewin-border"
      />
    </AdminShell>
  );
}
