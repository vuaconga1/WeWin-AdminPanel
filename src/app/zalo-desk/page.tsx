import { redirect } from "next/navigation";
import { requirePanelPage } from "@/lib/require-admin-page";
import { canSee } from "@/lib/page-access";

export const dynamic = "force-dynamic";

/** Legacy URL resolves to the first enabled Zalo tab. */
export default async function ZaloDeskPage() {
  const user = await requirePanelPage("/zalo");
  redirect(canSee(user, "zalo.xvnt") ? "/zalo?tab=xvnt"
    : canSee(user, "zalo.ntl") ? "/zalo?tab=ntl"
    : canSee(user, "zalo.personal") ? "/zalo?tab=personal"
    : "/zalo?tab=oa");
}
