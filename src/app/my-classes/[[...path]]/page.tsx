import { redirect, notFound } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { requirePanelPage } from "@/lib/require-admin-page";
import { listProducts } from "@/lib/products";
import { allowed } from "@/lib/class-web";
import { MyClasses } from "@/components/class-web/my-classes";

export default async function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  if (path.length > 1 || (path.length && !/^(NTL|XVNT)-WW\d+$/.test(path[0]))) notFound();
  const user = await requirePanelPage("/my-classes" + (path.length ? "/" + path[0] : ""));
  if (!allowed(user.role)) redirect("/");
  return (
    <AdminShell user={user} products={listProducts()} active="my-classes">
      <MyClasses key={path[0] || "list"} id={path[0]} />
    </AdminShell>
  );
}
