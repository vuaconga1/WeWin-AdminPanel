"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import {
  parseZaloHubTab,
  type ZaloHubTab,
} from "@/lib/zalo-desk/branch-slot";

type TabItem = {
  id: ZaloHubTab;
  label: string;
  kind: "oa" | "campus" | "personal";
};

const TAB_ITEMS: TabItem[] = [
  { id: "oa", label: "Zalo OA", kind: "oa" },
  { id: "xvnt", label: "Zalo XVNT", kind: "campus" },
  { id: "ntl", label: "Zalo NTL", kind: "campus" },
  { id: "desk", label: "Zalo cá nhân", kind: "personal" },
];

type Props = {
  canCampus: boolean;
  canPersonalDesk: boolean;
  initialTab?: ZaloHubTab;
};

export function ZaloHubTabs({
  canCampus,
  canPersonalDesk,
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
        canCampus,
        canPersonalDesk,
      }),
    [searchParams, initialTab, canCampus, canPersonalDesk, defaultTab],
  );

  const visibleTabs = TAB_ITEMS.filter((item) => {
    if (item.kind === "oa") return true;
    if (item.kind === "campus") return canCampus;
    if (item.kind === "personal") return canPersonalDesk;
    return false;
  });

  return (
    <nav
      className="flex items-center justify-center gap-1"
      aria-label="Zalo panels"
    >
      {visibleTabs.map((item) => {
        const active = tab === item.id;
        return (
          <Link
            key={item.id}
            href={`/zalo?tab=${item.id}`}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition ${
              active
                ? "bg-white text-wewin-navy shadow-sm"
                : "text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
