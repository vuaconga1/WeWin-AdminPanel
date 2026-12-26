import { canSee, canWrite } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { ZaloHubTabs } from "@/components/zalo/zalo-hub-tabs";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { parseZaloHubTab } from "@/lib/zalo-desk/branch-slot";
import { getZaloEnvConfig } from "@/lib/zalo/config";
import {
  hasStoredOAuthTokens,
  zaloOAuthCallbackUrl,
  zaloWebhookUrl,
} from "@/lib/zalo/oauth";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

export const dynamic = "force-dynamic";

const ZaloHub = nextDynamic(
  () =>
    import("@/components/zalo/zalo-hub").then((m) => ({
      default: m.ZaloHub,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Chat…" /> },
);

type PageProps = {
  searchParams: Promise<{ tab?: string; oa?: string }>;
};

export default async function ZaloPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const user = await requirePanelPage(sp.tab === "messenger" ? "/zalo?tab=messenger" : "/zalo");

  const products = listProducts();
  const env = getZaloEnvConfig();
  const authorized = await hasStoredOAuthTokens().catch(() => false);
  const zalo: ZaloPublicConfig = {
    ...env,
    authorized,
    oauthStartPath: "/api/zalo/oauth/start",
    oauthCallbackUrl: zaloOAuthCallbackUrl(),
    webhookUrl: zaloWebhookUrl(),
  };
  const canOa = canSee(user, "zalo.oa");
  const xvnt = canSee(user, "zalo.xvnt");
  const ntl = canSee(user, "zalo.ntl");
  const campus = xvnt && ntl ? null : xvnt ? "XVNT" : ntl ? "NTL" : null;
  const canCampus = xvnt || ntl;
  const canPersonalDesk = canSee(user, "zalo.personal");
  const canMessenger = canSee(user, "zalo.messenger");
  const canHistory = canSee(user, "zalo.history");
  const canAddAccount =
    user.role === "ADMIN" ||
    canWrite(user, "zalo.personal", "create") ||
    canWrite(user, "zalo.messenger", "create");
  const initialTab = parseZaloHubTab(sp.tab, {
    canOa,
    canCampus,
    campus,
    canPersonalDesk,
    canMessenger,
    canHistory,
  });

  return (
    <AdminShell
      user={user}
      products={products}
      active="zalo"
      flush
      headerCenter={
        <Suspense fallback={null}>
          <ZaloHubTabs
            canOa={canOa}
            canCampus={canCampus}
            campus={campus}
            canPersonalDesk={canPersonalDesk}
            canMessenger={canMessenger}
            canHistory={canHistory}
            canAddAccount={canAddAccount}
            initialTab={initialTab}
          />
        </Suspense>
      }
    >
      <Suspense
        fallback={<PanelLoadingFallback label="Đang tải Chat…" />}
      >
        <ZaloHub
          zalo={zalo}
          canViewAccounts={canSee(user, "accounts")}
          writes={user.writes?.filter(key => key.startsWith("zalo.")) ?? []}
          canOa={canOa}
          canCampus={canCampus}
          campus={campus}
          canPersonalDesk={canPersonalDesk}
          canMessenger={canMessenger}
          canHistory={canHistory}
          userRole={user.role}
          initialTab={initialTab}
        />
      </Suspense>
    </AdminShell>
  );
}
