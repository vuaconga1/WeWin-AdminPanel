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
  canOa: boolean;
  canCampus: boolean;
  campus?: "NTL" | "XVNT" | null;
  canPersonalDesk: boolean;
  initialTab?: ZaloHubTab;
};

export function ZaloHubTabs({
  canOa,
  canCampus,
  campus,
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
        canOa,
        canCampus,
        campus,
        canPersonalDesk,
      }),
    [searchParams, initialTab, canOa, canCampus, campus, canPersonalDesk, defaultTab],
  );

  const visibleTabs = TAB_ITEMS.filter((item) => {
    if (item.kind === "oa") return canOa;
    if (item.kind === "campus") return canCampus && (!campus || item.id === campus.toLowerCase());
    if (item.kind === "personal") return canPersonalDesk;
    return false;
  });

  return (
    <nav
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto sm:gap-1"
      aria-label="Zalo panels"
    >
      {visibleTabs.map((item) => {
        const active = tab === item.id;
        return (
          <Link
            key={item.id}
            href={`/zalo?tab=${item.id}`}
            aria-current={active ? "page" : undefined}
            aria-label={item.label}
            className={`shrink-0 whitespace-nowrap rounded-full px-2 py-2 text-xs font-medium transition sm:px-3.5 sm:text-[13px] ${
              active
                ? "bg-white text-wewin-navy shadow-sm"
                : "text-white/75 hover:bg-white/10 hover:text-white"
            }`}
          >
            <span className="hidden sm:inline">{item.label}</span>
            <span className="sm:hidden">{item.label.replace(/^Zalo /, "")}</span>
          </Link>
        );
      })}
    </nav>
  );
}
