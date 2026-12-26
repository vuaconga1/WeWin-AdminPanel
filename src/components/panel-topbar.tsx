"use client";

import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

export type PanelTopbarTab = {
  id: string;
  label: string;
  badge?: number;
  icon?: ReactNode;
};

type Props = {
  kicker: string;
  tabs: PanelTopbarTab[];
  activeId: string;
  onChange: (id: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  ariaLabel: string;
};

const idleTab =
  "border-transparent bg-transparent font-medium text-slate-200 shadow-none hover:bg-transparent hover:text-white";

const activeTab =
  "border-transparent bg-transparent font-bold text-white shadow-none";

export function PanelTopbar({
  kicker,
  tabs,
  activeId,
  onChange,
  onRefresh,
  refreshing = false,
  ariaLabel,
}: Props) {
  return (
    <header className="border-b border-white/10 bg-[linear-gradient(180deg,#0d1b3e_0%,#142852_70%,#0a1530_100%)] text-[#eef2ff] shadow-none">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-3 py-2 sm:px-[18px] xl:grid-cols-[minmax(100px,1fr)_auto_minmax(100px,1fr)] xl:gap-3 xl:py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <small className="block truncate text-[10px] font-bold uppercase tracking-[0.04em] text-[rgb(232_212_139/0.85)]">
            {kicker}
          </small>
        </div>

        <nav
          role="tablist"
          aria-label={ariaLabel}
          className="col-span-full row-start-2 flex min-w-0 items-center gap-1 overflow-x-auto xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:flex-wrap xl:justify-center"
        >
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChange(tab.id)}
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-[13px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wewin-gold aria-selected:border-wewin-gold-soft sm:px-3.5 ${
                  active ? activeTab : idleTab
                }`}
              >
                {tab.icon}
                {tab.label}
                {tab.badge && tab.badge > 0 ? (
                  <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-wewin-navy">
                    {tab.badge > 99 ? "99+" : tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center justify-end gap-2.5">
          {onRefresh ? (
            <button
              type="button"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/20 bg-white/10 text-white shadow-[0_2px_8px_rgb(0_0_0/0.18),inset_0_1px_0_rgb(255_255_255/0.08)] transition-colors hover:border-[rgb(212_175_55/0.5)] hover:bg-white/15 disabled:cursor-wait disabled:opacity-65"
              title="Tải lại"
              aria-label="Tải lại"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden
              />
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
