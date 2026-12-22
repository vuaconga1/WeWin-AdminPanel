import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { HubHome } from "@/components/hub-home";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canSee, tabsFor } from "@/lib/page-access";
import { isTeachingRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function HomePage({searchParams}: { searchParams: Promise<{tab?: string}> }) {
  const user = await requirePanelPage("/");
  const tab = (await searchParams).tab;
  if (isTeachingRole(user.role) && tab === "working-schedule") redirect("/working-schedule");
  if (tab === "chats" && canSee(user, "zalo.history")) redirect("/zalo?tab=history");
  const products = listProducts();
  const allowed = tabsFor(user, "home");
  return (
    <AdminShell user={user} products={products} active="home">
      <Suspense fallback={<PanelLoadingFallback />}>
        {allowed.length ? (
          <HubHome allowed={allowed} pages={user.pages ?? []} teachingOnly={isTeachingRole(user.role)} />
        ) : (
          <p className="rounded-xl bg-white p-6 text-wewin-navy">Bạn chưa được cấp quyền xem trang nào. Vui lòng liên hệ quản trị viên.</p>
        )}
      </Suspense>
    </AdminShell>
  );
}
