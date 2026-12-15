import { redirect } from "next/navigation";
import { requirePanelPage } from "@/lib/require-admin-page";
import {
  canAccessZaloCampusSlots,
  canAccessZaloDesk,
  canAccessZaloPersonalDesk,
} from "@/lib/zalo-desk/access";
import { defaultHomePath } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Legacy URL — Desk lives under `/zalo?tab=xvnt|ntl|desk`. */
export default async function ZaloDeskPage() {
  const user = await requirePanelPage("/zalo");
  if (!canAccessZaloDesk(user.role)) {
    redirect(defaultHomePath(user.role));
  }
  if (canAccessZaloCampusSlots(user.role)) {
    redirect("/zalo?tab=xvnt");
  }
  if (canAccessZaloPersonalDesk(user.role)) {
    redirect("/zalo?tab=desk");
  }
  redirect(defaultHomePath(user.role));
}
