"use client";

import nextDynamic from "next/dynamic";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import {
  parseZaloHubTab,
  type ZaloDeskBranchSlot,
  type ZaloHubTab,
} from "@/lib/zalo-desk/branch-slot";
import { writeKey, type WriteAction } from "@/lib/page-access";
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
  writes: string[];
  canOa: boolean;
  canCampus: boolean;
  campus?: "NTL" | "XVNT" | null;
  canPersonalDesk: boolean;
  userRole: string;
  initialTab?: ZaloHubTab;
};

function HubPane({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={active ? "h-full min-h-0" : "hidden"}
      hidden={!active}
      inert={!active}
      aria-hidden={!active}
    >
      {children}
    </div>
  );
}

export function ZaloHub({
  zalo,
  canViewAccounts,
  writes,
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

  const [visited, setVisited] = useState<ZaloHubTab[]>(() => [tab]);
  useEffect(() => {
    setVisited((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
  }, [tab]);

  useEffect(() => {
    if (canOa) void import("@/components/zalo/zalo-app");
    if (canCampus || canPersonalDesk) {
      void import("@/components/zalo-desk/zalo-desk-app");
    }
  }, [canOa, canCampus, canPersonalDesk]);

  const canWriteTab = (hubTab: ZaloHubTab, action: WriteAction) =>
    writes.includes(writeKey("zalo." + hubTab, action));

  const campusTabs: { id: ZaloHubTab; slot: ZaloDeskBranchSlot }[] = [];
  if (canCampus && (!campus || campus === "XVNT")) {
    campusTabs.push({ id: "xvnt", slot: "XVNT" });
  }
  if (canCampus && (!campus || campus === "NTL")) {
    campusTabs.push({ id: "ntl", slot: "NTL" });
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {canOa && (visited.includes("oa") || tab === "oa") ? (
          <HubPane active={tab === "oa"}>
            <ZaloApp
              zalo={zalo}
              isAdmin={canWriteTab("oa", "update")}
              canSend={canWriteTab("oa", "create")}
              active={tab === "oa"}
            />
          </HubPane>
        ) : null}
        {campusTabs.map(({ id, slot }) =>
          visited.includes(id) || tab === id ? (
            <HubPane key={slot} active={tab === id}>
              <ZaloDeskApp
                canCreate={canWriteTab(id, "create")}
                canEdit={canWriteTab(id, "update")}
                canDelete={canWriteTab(id, "delete")}
                canViewAccounts={canViewAccounts}
                userRole={userRole}
                branchSlot={slot}
                active={tab === id}
              />
            </HubPane>
          ) : null,
        )}
        {canPersonalDesk && (visited.includes("desk") || tab === "desk") ? (
          <HubPane active={tab === "desk"}>
            <ZaloDeskApp userRole={userRole} active={tab === "desk"} />
          </HubPane>
        ) : null}
      </div>
    </div>
  );
}
