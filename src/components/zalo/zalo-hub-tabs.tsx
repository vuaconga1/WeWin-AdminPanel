"use client";

import { type MouseEvent } from "react";
import { Plus } from "lucide-react";
import { type ZaloHubTab } from "@/lib/zalo-desk/branch-slot";
import { requestChatAddAccount } from "@/lib/chat-hub-events";
import { openZaloHubTab, useZaloHubTab } from "@/hooks/use-zalo-hub-tab";

type TabItem = {
  id: ZaloHubTab;
  label: string;
  kind: "oa" | "campus" | "personal" | "messenger" | "history";
};

const TAB_ITEMS: TabItem[] = [
  { id: "oa", label: "Zalo OA", kind: "oa" },
  { id: "xvnt", label: "Zalo XVNT", kind: "campus" },
  { id: "ntl", label: "Zalo NTL", kind: "campus" },
  { id: "personal", label: "Zalo cá nhân", kind: "personal" },
  { id: "messenger", label: "Messenger", kind: "messenger" },
  { id: "history", label: "Chat history", kind: "history" },
];

type Props = {
  canOa: boolean;
  canCampus: boolean;
  campus?: "NTL" | "XVNT" | null;
  canPersonalDesk: boolean;
  canMessenger: boolean;
  canHistory: boolean;
  canAddAccount: boolean;
  initialTab?: ZaloHubTab;
};

export function ZaloHubTabs({
  canOa,
  canCampus,
  campus,
  canPersonalDesk,
  canMessenger,
  canHistory,
  canAddAccount,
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

  const visibleTabs = TAB_ITEMS.filter((item) => {
    if (item.kind === "oa") return canOa;
    if (item.kind === "campus") return canCampus && (!campus || item.id === campus.toLowerCase());
    if (item.kind === "personal") return canPersonalDesk;
    if (item.kind === "messenger") return canMessenger;
    if (item.kind === "history") return canHistory;
    return false;
  });

  const showAdd =
    canAddAccount && (tab === "xvnt" || tab === "ntl" || tab === "personal" || tab === "messenger");

  function openTab(event: MouseEvent<HTMLAnchorElement>, next: ZaloHubTab) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    if (next === tab) return;
    openZaloHubTab(next);
  }

  function prefetchTab(kind: TabItem["kind"]) {
    if (kind === "oa") void import("@/components/zalo/zalo-app");
    else if (kind === "messenger") void import("@/components/messenger/messenger-app");
    else if (kind === "history") void import("@/components/fastbots-chats");
    else void import("@/components/zalo-desk/zalo-desk-app");
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <nav
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto sm:gap-1"
        aria-label="Chat panels"
      >
        {visibleTabs.map((item) => {
          const active = tab === item.id;
          return (
            <a
              key={item.id}
              href={`/zalo?tab=${item.id}`}
              data-nav-progress="off"
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              onClick={(event) => openTab(event, item.id)}
              onMouseEnter={() => prefetchTab(item.kind)}
              onFocus={() => prefetchTab(item.kind)}
              className={`shrink-0 whitespace-nowrap rounded-full px-2 py-2 text-xs font-medium transition sm:px-3.5 sm:text-[13px] ${
                active
                  ? "bg-white text-wewin-navy shadow-sm"
                  : "text-white/75 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="hidden sm:inline">{item.label}</span>
              <span className="sm:hidden">{item.label.replace(/^Zalo /, "")}</span>
            </a>
          );
        })}
      </nav>
      {showAdd ? (
        <button
          type="button"
          title="Thêm tài khoản"
          aria-label="Thêm tài khoản"
          onClick={() => requestChatAddAccount()}
          className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-[#0068ff] shadow-sm hover:bg-[#e8f3ff]"
        >
          <Plus className="h-4 w-4" strokeWidth={3} />
        </button>
      ) : null}
    </div>
  );
}
