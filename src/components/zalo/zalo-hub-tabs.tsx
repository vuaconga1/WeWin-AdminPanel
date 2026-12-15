"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import {
  parseZaloHubTab,
  type ZaloHubTab,
} from "@/lib/zalo-desk/branch-slot";

const TAB_ITEMS: Array<{
  id: ZaloHubTab;
  label: string;
  desk?: boolean;
}> = [
  { id: "oa", label: "Zalo OA" },
  { id: "xvnt", label: "Zalo XVNT", desk: true },
  { id: "ntl", label: "Zalo NTL", desk: true },
];

type Props = {
  canDesk: boolean;
  initialTab?: ZaloHubTab;
};

export function ZaloHubTabs({ canDesk, initialTab }: Props) {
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

  const visibleTabs = TAB_ITEMS.filter((item) => !item.desk || canDesk);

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
