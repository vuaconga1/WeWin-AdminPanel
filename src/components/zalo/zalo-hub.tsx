"use client";

import nextDynamic from "next/dynamic";
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

export type ZaloHubTab = "oa" | "desk";

const ZaloApp = nextDynamic(
  () =>
    import("@/components/zalo/zalo-app").then((m) => ({
      default: m.ZaloApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Zalo OA…" /> },
);

const ZaloDeskApp = nextDynamic(
  () =>
    import("@/components/zalo-desk/zalo-desk-app").then((m) => ({
      default: m.ZaloDeskApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Zalo Desk…" /> },
);

type Props = {
  zalo: ZaloPublicConfig;
  isAdmin: boolean;
  canDesk: boolean;
  userRole: string;
  initialTab?: ZaloHubTab;
};

function parseTab(
  raw: string | null | undefined,
  canDesk: boolean,
): ZaloHubTab {
  if (raw === "oa") return "oa";
  if (canDesk) return "desk";
  return "oa";
}

export function ZaloHub({
  zalo,
  isAdmin,
  canDesk,
  userRole,
  initialTab,
}: Props) {
  const searchParams = useSearchParams();
  const defaultTab: ZaloHubTab = canDesk ? "desk" : "oa";
  const tab = useMemo(
    () =>
      parseTab(
        searchParams.get("tab") ?? initialTab ?? defaultTab,
        canDesk,
      ),
    [searchParams, initialTab, canDesk, defaultTab],
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === "desk" && canDesk ? (
          <ZaloDeskApp userRole={userRole} />
        ) : (
          <ZaloApp zalo={zalo} isAdmin={isAdmin} />
        )}
      </div>
    </div>
  );
}
