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
  canViewAccounts: boolean;
  isAdmin: boolean;
  canOa: boolean;
  canCampus: boolean;
  campus?: "NTL" | "XVNT" | null;
  canPersonalDesk: boolean;
  userRole: string;
  initialTab?: ZaloHubTab;
};

export function ZaloHub({
  zalo,
  canViewAccounts,
  isAdmin,
  canOa,
  canCampus,
  campus,
  canPersonalDesk,
  userRole,
  initialTab,
}: Props) {
  const searchParams = useSearchParams();
  const defaultTab: ZaloHubTab = canCampus
    ? "xvnt"
    : canPersonalDesk
      ? "oa"
      : "oa";
  const tab = useMemo(
    () =>
      parseZaloHubTab(searchParams.get("tab") ?? initialTab ?? defaultTab, {
        canOa,
        canCampus,
        campus,
        canPersonalDesk,
      }),
    [searchParams, initialTab, canOa, canCampus, campus, canPersonalDesk, defaultTab],
  );

  const deskBranch: ZaloDeskBranchSlot | null =
    canCampus && tab === "ntl"
      ? "NTL"
      : canCampus && tab === "xvnt"
        ? "XVNT"
        : null;

  const showPersonalDesk = canPersonalDesk && tab === "desk";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className="min-h-0 flex-1 overflow-hidden">
        {deskBranch ? (
          <ZaloDeskApp
            key={deskBranch}
            canViewAccounts={canViewAccounts}
            userRole={userRole}
            branchSlot={deskBranch}
          />
        ) : showPersonalDesk ? (
          <ZaloDeskApp key="personal" userRole={userRole} />
        ) : (
          <ZaloApp zalo={zalo} isAdmin={isAdmin} />
        )}
      </div>
    </div>
  );
}
