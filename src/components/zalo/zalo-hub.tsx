"use client";

import nextDynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { useZaloHubTab } from "@/hooks/use-zalo-hub-tab";
import {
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
  { loading: () => <PanelLoadingFallback label="Đang tải Zalo…" /> },
);

const MessengerApp = nextDynamic(
  () =>
    import("@/components/messenger/messenger-app").then((m) => ({
      default: m.MessengerApp,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Messenger…" /> },
);

const FastbotsChats = nextDynamic(
  () =>
    import("@/components/fastbots-chats").then((m) => ({
      default: m.FastbotsChats,
    })),
  { loading: () => <PanelLoadingFallback label="Đang tải Chat history…" /> },
);

type Props = {
  zalo: ZaloPublicConfig;
  canViewAccounts: boolean;
  writes: string[];
  canOa: boolean;
  canCampus: boolean;
  campus?: "NTL" | "XVNT" | null;
  canPersonalDesk: boolean;
  canMessenger: boolean;
  canHistory: boolean;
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
  canMessenger,
  canHistory,
  userRole,
  initialTab,
}: Props) {
  const tab = useZaloHubTab(
    {
      canOa,
      canCampus,
      campus,
      canPersonalDesk,
      canMessenger,
      canHistory,
    },
    initialTab,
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
    if (canMessenger) void import("@/components/messenger/messenger-app");
    if (canHistory) void import("@/components/fastbots-chats");
  }, [canOa, canCampus, canPersonalDesk, canMessenger, canHistory]);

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
        {canPersonalDesk && (visited.includes("personal") || visited.includes("desk") || tab === "personal") ? (
          <HubPane active={tab === "personal"}>
            <ZaloDeskApp
              canCreate={canWriteTab("personal", "create")}
              canEdit={canWriteTab("personal", "update")}
              canDelete={canWriteTab("personal", "delete")}
              userRole={userRole}
              personal
              active={tab === "personal"}
            />
          </HubPane>
        ) : null}
        {canMessenger && (visited.includes("messenger") || tab === "messenger") ? (
          <HubPane active={tab === "messenger"}>
            <MessengerApp
              active={tab === "messenger"}
              canConnect={canWriteTab("messenger", "create")}
              canSend={canWriteTab("messenger", "create")}
            />
          </HubPane>
        ) : null}
        {canHistory && (visited.includes("history") || tab === "history") ? (
          <HubPane active={tab === "history"}>
            <div className="h-full overflow-y-auto bg-wewin-bg p-4 sm:p-5">
              <FastbotsChats hideHero />
            </div>
          </HubPane>
        ) : null}
      </div>
    </div>
  );
}
