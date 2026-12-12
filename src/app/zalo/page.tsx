import nextDynamic from "next/dynamic";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { isAdminRole } from "@/lib/session";
import { canAccessZaloDesk } from "@/lib/zalo-desk/access";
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
  const canDesk = canAccessZaloDesk(user.role);
  const sp = await searchParams;
  const initialTab =
    sp.tab === "oa" ? "oa" : canDesk ? "desk" : "oa";

  return (
    <AdminShell
      user={user}
      products={products}
      active={initialTab === "desk" ? "zalo-desk" : "zalo-oa"}
      flush
    >
      <Suspense
        fallback={<PanelLoadingFallback label="Đang tải Zalo…" />}
      >
        <ZaloHub
          zalo={zalo}
          isAdmin={isAdminRole(user.role)}
          canDesk={canDesk}
          userRole={user.role}
          initialTab={initialTab}
        />
      </Suspense>
    </AdminShell>
  );
}
