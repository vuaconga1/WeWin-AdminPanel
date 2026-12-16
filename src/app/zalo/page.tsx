import nextDynamic from "next/dynamic";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { ZaloHubTabs } from "@/components/zalo/zalo-hub-tabs";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { defaultHomePath, isAdminRole } from "@/lib/session";
import {
  getZaloDeskCampus,
  canAccessZalo,
  canAccessZaloCampusSlots,
  canAccessZaloPersonalDesk,
} from "@/lib/zalo-desk/access";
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
  { loading: () => <PanelLoadingFallback label="Đang tải Zalo…" /> },
);

type PageProps = {
  searchParams: Promise<{ tab?: string; oa?: string }>;
};

export default async function ZaloPage({ searchParams }: PageProps) {
  const user = await requirePanelPage("/zalo");
  if (!canAccessZalo(user.role)) {
    redirect(defaultHomePath(user.role));
  }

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
  const campus = await getZaloDeskCampus(user);
  const canCampus = canAccessZaloCampusSlots(user.role) && (isAdminRole(user.role) || !!campus);
  const canPersonalDesk = canAccessZaloPersonalDesk(user.role);
  const sp = await searchParams;
  const initialTab = parseZaloHubTab(sp.tab, { canCampus, campus, canPersonalDesk });

  return (
    <AdminShell
      user={user}
      products={products}
      active="zalo"
      flush
      headerCenter={
        <Suspense fallback={null}>
          <ZaloHubTabs
            canCampus={canCampus}
            campus={campus}
            canPersonalDesk={canPersonalDesk}
            initialTab={initialTab}
          />
        </Suspense>
      }
    >
      <Suspense
        fallback={<PanelLoadingFallback label="Đang tải Zalo…" />}
      >
        <ZaloHub
          zalo={zalo}
          isAdmin={isAdminRole(user.role)}
          canCampus={canCampus}
          campus={campus}
          canPersonalDesk={canPersonalDesk}
          userRole={user.role}
          initialTab={initialTab}
        />
      </Suspense>
    </AdminShell>
  );
}
