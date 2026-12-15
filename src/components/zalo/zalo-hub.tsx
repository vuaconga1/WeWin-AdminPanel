"use client";

import nextDynamic from "next/dynamic";
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import {
  parseZaloHubTab,
  type ZaloDeskBranchSlot,
  type ZaloHubTab,
} from "@/lib/zalo-desk/branch-slot";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

export type { ZaloHubTab };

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

export function ZaloHub({
  zalo,
  isAdmin,
  canDesk,
  userRole,
  initialTab,
}: Props) {
  const searchParams = useSearchParams();
  const defaultTab: ZaloHubTab = canDesk ? "xvnt" : "oa";
  const tab = useMemo(
    () =>
      parseZaloHubTab(
        searchParams.get("tab") ?? initialTab ?? defaultTab,
        canDesk,
      ),
    [searchParams, initialTab, canDesk, defaultTab],
  );

  const deskBranch: ZaloDeskBranchSlot | null =
    tab === "ntl" ? "NTL" : tab === "xvnt" ? "XVNT" : null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className="min-h-0 flex-1 overflow-hidden">
        {deskBranch && canDesk ? (
          <ZaloDeskApp
            key={deskBranch}
            userRole={userRole}
            branchSlot={deskBranch}
          />
        ) : (
          <ZaloApp zalo={zalo} isAdmin={isAdmin} />
        )}
      </div>
    </div>
  );
}
