import { redirect } from "next/navigation";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canAccessZaloDesk } from "@/lib/zalo-desk/access";
import { defaultHomePath } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Legacy URL — Desk campus slots live under `/zalo?tab=xvnt|ntl`. */
export default async function ZaloDeskPage() {
  const user = await requirePanelPage("/zalo");
  if (!canAccessZaloDesk(user.role)) {
    redirect(defaultHomePath(user.role));
  }
  redirect("/zalo?tab=xvnt");
}
