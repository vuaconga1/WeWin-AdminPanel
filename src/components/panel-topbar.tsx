"use client";

import { RefreshCw } from "lucide-react";

export type PanelTopbarTab = {
  id: string;
  label: string;
  badge?: number;
};

type Props = {
  kicker: string;
  tabs: PanelTopbarTab[];
  activeId: string;
  onChange: (id: string) => void;
  userName: string;
  roleLabel: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  ariaLabel: string;
};

export function panelRoleLabel(role: string): string {
  if (role === "ADMIN") return "Quản trị viên";
  if (role === "ACA") return "ACA";
  return "Office";
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts
    .slice(-2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

const idleTab =
  "border-transparent bg-transparent font-medium text-slate-200 shadow-none hover:bg-transparent hover:text-white";

const activeTab =
  "border-transparent bg-transparent font-bold text-white shadow-none";

export function PanelTopbar({
  kicker,
  tabs,
  activeId,
  onChange,
  userName,
  roleLabel,
  onRefresh,
  refreshing = false,
  ariaLabel,
}: Props) {
  return (
    <header className="border-b border-white/10 bg-[linear-gradient(180deg,#0d1b3e_0%,#142852_70%,#0a1530_100%)] text-[#eef2ff] shadow-none">
      <div className="grid items-center gap-2.5 px-3.5 py-3 sm:px-[18px] lg:grid-cols-[minmax(140px,1fr)_auto_minmax(160px,1fr)] lg:gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/wewin-logo.png"
            alt="WeWIN Education"
            className="h-9 w-auto shrink-0 mix-blend-screen"
          />
          <small className="block truncate text-[10px] font-bold uppercase tracking-[0.04em] text-[rgb(232_212_139/0.85)]">
            {kicker}
          </small>
        </div>

        <nav
          role="tablist"
          aria-label={ariaLabel}
          className="-mx-0.5 flex min-w-0 items-center gap-1 overflow-x-auto px-0.5 lg:mx-0 lg:flex-wrap lg:justify-center lg:overflow-visible lg:px-0"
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
                className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-none border-0 px-3.5 py-2 text-[13px] outline-none transition-colors focus-visible:outline-none ${
                  active ? activeTab : idleTab
                }`}
              >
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
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-wewin-accent-blue-bg text-[11px] font-bold text-wewin-navy">
              {initials(userName)}
            </span>
            <span className="hidden min-w-0 sm:block">
              <strong className="block max-w-[140px] truncate text-xs font-semibold text-white">
                {userName}
              </strong>
              <small className="mt-0.5 block truncate text-[10px] text-wewin-gold-soft">
                {roleLabel}
              </small>
            </span>
          </div>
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
