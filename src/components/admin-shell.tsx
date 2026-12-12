"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  MessageCircle,
  MessagesSquare,
  Shield,
  Ticket,
  Users,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/session";
import {
  canViewContracts,
  defaultHomePath,
  isAccountantRole,
  isAdminRole,
  isAcaRole,
  isLeaderRole,
  isTaRole,
  isTeacherRole,
} from "@/lib/roles";
import type { ProductId, ProductLink } from "@/lib/products";
import { getMessages, t } from "@/i18n/get-messages";
import { ChangePasswordDialog } from "@/components/change-password-dialog";
import { SidebarAvatar } from "@/components/sidebar-avatar";
import { PanelTaskNotifications } from "@/components/panel-task-notifications";
import { useInactivityLogout } from "@/hooks/use-inactivity-logout";
import { canAccessZaloDesk } from "@/lib/zalo-desk/access-client";
import type { NoticeSlice, SidebarNotices } from "@/lib/sidebar-notices-types";
import { SIDEBAR_NOTICES_EVENT } from "@/lib/sidebar-notices-events";
import { cachedFetch, invalidateCache, peekCache, prefetchNavData } from "@/lib/client-cache";

const SIDEBAR_NOTICES_CACHE_KEY = "/api/sidebar-notices";
const SIDEBAR_NOTICES_TTL_MS = 45_000;

type ActiveNav =
  | "home"
  | "academic"
  | "contracts"
  | "workspace"
  | "tickets"
  | "zalo-oa"
  | "zalo-desk"
  | "admin"
  | "admin-accounts"
  | ProductId;

type Props = {
  user: SessionUser;
  products: ProductLink[];
  active: ActiveNav;
  children: React.ReactNode;
  locale?: "vi" | "en";
  /** Drop main gutters + max-width so content sits flush against the sidebar. */
  flush?: boolean;
};

const SIDEBAR_COLLAPSED_KEY = "wewin_admin_sidebar_collapsed";
const NOTICE_POLL_MS = 60_000;

function navItemClass(active: boolean, compact: boolean) {
  if (compact) {
    return `relative mx-1 flex items-center justify-center rounded-full p-2.5 text-sm font-medium transition ${
      active
        ? "wewin-nav-active text-white"
        : "text-zinc-600 hover:bg-white/70 hover:text-zinc-900"
    }`;
  }
  return `relative mx-1 flex items-center gap-3 rounded-full px-3 py-2.5 text-sm font-medium transition ${
    active
      ? "wewin-nav-active text-white"
      : "text-zinc-600 hover:bg-white/70 hover:text-zinc-900"
  }`;
}

function noticeTotal(slice?: NoticeSlice) {
  return (slice?.work ?? 0) + (slice?.news ?? 0);
}

function noticeHint(
  slice?: NoticeSlice,
  kind?: "workspace" | "tickets" | "zalo" | "product",
) {
  if (!slice) return "";
  if (kind === "zalo" && slice.news > 0) {
    return `${slice.news} tin nhắn chưa đọc`;
  }
  const parts: string[] = [];
  if (slice.work > 0) {
    parts.push(
      kind === "tickets"
        ? `${slice.work} ticket mới`
        : `${slice.work} việc chưa xong`,
    );
  }
  if (slice.news > 0) parts.push(`${slice.news} thông báo mới`);
  return parts.join(" · ");
}

/** Messaging-style unread badge: red count pill only (no bell / highlight). */
function NoticeBadge({
  count,
  compact,
}: {
  count: number;
  compact: boolean;
}) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  const pill = (
    <span className="grid min-w-[1.1rem] place-items-center rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-5 text-white">
      {label}
    </span>
  );
  if (compact) {
    return (
      <span className="absolute -right-1 -top-1" aria-hidden>
        {pill}
      </span>
    );
  }
  return (
    <span className="ml-auto inline-flex shrink-0" aria-hidden>
      {pill}
    </span>
  );
}

export function AdminShell({
  user,
  products,
  active,
  children,
  locale = "vi",
  flush = false,
}: Props) {
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [notices, setNotices] = useState<SidebarNotices | null>(() =>
    peekCache<SidebarNotices>(SIDEBAR_NOTICES_CACHE_KEY),
  );

  useInactivityLogout(true);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (stored === "1" || stored === "true") setCollapsed(true);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load(force = false) {
      try {
        const body = await cachedFetch<SidebarNotices>(
          SIDEBAR_NOTICES_CACHE_KEY,
          async () => {
            const res = await fetch("/api/sidebar-notices", {
              cache: "no-store",
            });
            if (!res.ok) throw new Error("NOTICES_FAILED");
            return (await res.json()) as SidebarNotices;
          },
          SIDEBAR_NOTICES_TTL_MS,
          { force },
        );
        if (!cancelled) setNotices(body);
      } catch {
        /* sidebar stays usable without counts */
      }
    }

    void load();
    // Respect client TTL — do not force every tick (EPES poll discipline).
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(false);
    }, NOTICE_POLL_MS);

    function onRefresh() {
      invalidateCache(SIDEBAR_NOTICES_CACHE_KEY);
      void load(true);
    }
    function onVisible() {
      if (document.visibilityState === "visible") void load(false);
    }
    window.addEventListener(SIDEBAR_NOTICES_EVENT, onRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(SIDEBAR_NOTICES_EVENT, onRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const displayName = user.fullName || user.username;
  const isAdmin = isAdminRole(user.role);
  const isAca = isAcaRole(user.role);
  const isAccountant = isAccountantRole(user.role);
  const isLeader = isLeaderRole(user.role);
  const isTeacher = isTeacherRole(user.role);
  const isTa = isTaRole(user.role);
  const showContracts = canViewContracts(user.role);
  const showZaloDesk = canAccessZaloDesk(user.role);
  const homeHref = defaultHomePath(user.role);
  const roleLabel = isAdmin
    ? t(m, "roleAdmin")
    : isAccountant
      ? t(m, "roleAccountant")
      : isLeader
        ? t(m, "roleLeader")
        : isTeacher
          ? t(m, "roleTeacher")
          : isTa
            ? t(m, "roleTa")
            : isAca
              ? t(m, "roleAca")
              : t(m, "roleOffice");
  const accountStatus = isAdmin
    ? t(m, "accountStatusAdmin")
    : isAccountant
      ? t(m, "accountStatusAccountant")
      : isLeader
        ? t(m, "accountStatusLeader")
        : isTeacher
          ? t(m, "accountStatusTeacher")
          : isTa
            ? t(m, "accountStatusTa")
            : isAca
              ? t(m, "accountStatusAca")
              : t(m, "accountStatusOffice");
  const navProducts = isAccountant ? [] : products;
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "A";

  function SidebarBody({ compact }: { compact: boolean }) {
    function item(opts: {
      href: string;
      itemActive: boolean;
      title: string;
      icon: ReactNode;
      notice?: NoticeSlice;
      noticeKind?: "workspace" | "tickets" | "zalo" | "product";
      key?: string;
    }) {
      const hint = noticeHint(opts.notice, opts.noticeKind);
      const count = noticeTotal(opts.notice);
      const title = hint ? `${opts.title} · ${hint}` : opts.title;
      return (
        <Link
          key={opts.key}
          href={opts.href}
          prefetch={false}
          onMouseEnter={() => prefetchNavData(opts.href)}
          onFocus={() => prefetchNavData(opts.href)}
          onClick={() => setOpen(false)}
          className={navItemClass(opts.itemActive, compact)}
          title={title}
          aria-label={title}
        >
          <span className="relative shrink-0">
            {opts.icon}
            {compact ? <NoticeBadge count={count} compact /> : null}
          </span>
          {!compact ? (
            <span className="min-w-0 flex-1 truncate">{opts.title}</span>
          ) : null}
          {!compact ? (
            <NoticeBadge count={count} compact={false} />
          ) : null}
        </Link>
      );
    }

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b border-wewin-border/70 px-1 pb-4 pt-3">
          <div
            className={`flex items-center gap-3 ${compact ? "justify-center" : ""}`}
          >
            <SidebarAvatar
              initials={initials}
              changeLabel={t(m, "changeAvatar")}
              compact={compact}
            />
            {!compact ? (
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-wewin-navy">
                  {displayName}
                </p>
                <span
                  className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    isAdmin
                      ? "bg-amber-100 text-amber-800"
                      : "bg-sky-100 text-sky-800"
                  }`}
                >
                  {roleLabel}
                </span>
              </div>
            ) : null}
          </div>
          {!compact ? (
            <div className="mt-3 space-y-2">
              <div className="rounded-xl border border-wewin-border/80 bg-white/70 px-3 py-2 text-xs text-zinc-600">
                {accountStatus}
              </div>
              <button
                type="button"
                onClick={() => setPasswordOpen(true)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-wewin-border/80 bg-white px-3 py-2 text-xs font-semibold text-wewin-navy hover:bg-white/90"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden />
                {t(m, "changePassword")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPasswordOpen(true)}
              className="mt-3 grid h-9 w-9 place-items-center rounded-full border border-wewin-border/80 bg-white text-wewin-navy hover:bg-white/90"
              title={t(m, "changePassword")}
              aria-label={t(m, "changePassword")}
            >
              <KeyRound className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>

        <nav className="mt-4 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-4">
          {item({
            href: homeHref,
            itemActive: active === "home",
            title: isAccountant ? t(m, "navSalePipeline") : t(m, "navHome"),
            icon: <ClipboardList className="h-4 w-4 shrink-0" aria-hidden />,
          })}
          {!isAccountant
            ? item({
                href: "/workspace",
                itemActive: active === "workspace",
                title: t(m, "navWorkspace"),
                icon: <Briefcase className="h-4 w-4 shrink-0" aria-hidden />,
                notice: notices?.workspace,
                noticeKind: "workspace",
              })
            : null}
          {!isAccountant && (isAdmin || isAca || isLeader)
            ? item({
                href: "/academic",
                itemActive: active === "academic",
                title: t(m, "navAcademic"),
                icon: <BookOpen className="h-4 w-4 shrink-0" aria-hidden />,
              })
            : null}
          {showContracts
            ? item({
                href: "/contracts",
                itemActive: active === "contracts",
                title: t(m, "navContracts"),
                icon: <FileText className="h-4 w-4 shrink-0" aria-hidden />,
              })
            : null}
          {!isAccountant
            ? item({
                href: "/tickets",
                itemActive: active === "tickets",
                title: t(m, "navTickets"),
                icon: <Ticket className="h-4 w-4 shrink-0" aria-hidden />,
                notice: notices?.tickets,
                noticeKind: "tickets",
              })
            : null}
          {!isAccountant && showZaloDesk
            ? item({
                href: "/zalo?tab=desk",
                itemActive: active === "zalo-desk",
                title: t(m, "navZaloDesk"),
                icon: (
                  <MessagesSquare className="h-4 w-4 shrink-0" aria-hidden />
                ),
                notice: notices
                  ? { work: 0, news: notices.zaloDesk }
                  : undefined,
                noticeKind: "zalo",
              })
            : null}
          {!isAccountant
            ? item({
                href: "/zalo?tab=oa",
                itemActive: active === "zalo-oa",
                title: t(m, "navZaloOa"),
                icon: (
                  <MessageCircle className="h-4 w-4 shrink-0" aria-hidden />
                ),
                notice: notices
                  ? { work: 0, news: notices.zaloOa }
                  : undefined,
                noticeKind: "zalo",
              })
            : null}

          {isAdmin ? (
            <>
              {item({
                href: "/admin/accounts",
                itemActive: active === "admin-accounts",
                title: t(m, "navAdminAccounts"),
                icon: <Users className="h-4 w-4 shrink-0" aria-hidden />,
              })}
              {item({
                href: "/admin",
                itemActive: active === "admin",
                title: t(m, "navAdminLogs"),
                icon: <Shield className="h-4 w-4 shrink-0" aria-hidden />,
              })}
            </>
          ) : null}

          {!isAccountant ? (
            <p
              className={`mx-3 mt-4 mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400 ${
                compact ? "sr-only" : ""
              }`}
            >
              {t(m, "navAdminProducts")}
            </p>
          ) : null}

          {navProducts.map((p) => {
            const label = locale === "en" ? p.nameEn : p.nameVi;
            return item({
              key: p.id,
              href: p.href,
              itemActive: active === p.id,
              title: label,
              icon: <BookOpen className="h-4 w-4 shrink-0" aria-hidden />,
              notice: notices?.products[p.id],
              noticeKind: "product",
            });
          })}
        </nav>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="wewin-site-header sticky top-0 z-40 border-b border-white/10 bg-wewin-navy text-white">
        <div className="flex h-full items-center gap-3 px-3 sm:px-5">
          <button
            type="button"
            className="grid h-10 w-10 place-items-center rounded-lg text-white/90 hover:bg-white/10 lg:hidden"
            aria-label="Menu"
            onClick={() => setOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="min-w-0 shrink-0">
            <img
              src="/wewin-logo.png"
              alt="WeWIN Education"
              className="h-9 w-auto mix-blend-screen"
            />
          </div>

          <div className="min-w-0 flex-1" />

          <PanelTaskNotifications />

          <div className="hidden items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/90 sm:inline-flex">
            <Globe className="h-3.5 w-3.5 text-wewin-gold" aria-hidden />
            WeWIN Admin
          </div>

          <span className="hidden text-xs font-semibold text-white/70 sm:inline">
            VI
          </span>

          <form action="/api/logout" method="post">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-sm font-medium text-white hover:bg-white/10"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">{t(m, "logout")}</span>
            </button>
          </form>
        </div>
      </header>

      <div
        className={`flex ${
          flush ? "h-[calc(100vh-4rem)] min-h-0" : "min-h-[calc(100vh-4rem)]"
        }`}
      >
        <aside
          className="wewin-sidebar-rail wewin-sidebar-surface sticky top-16 hidden h-[calc(100vh-4rem)] shrink-0 flex-col lg:flex"
          data-collapsed={collapsed ? "true" : "false"}
        >
          <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-0">
            <SidebarBody compact={collapsed} />
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            className={`m-2 flex items-center gap-2 rounded-lg border border-wewin-border/80 bg-white/60 px-2 py-2 text-xs font-medium text-zinc-600 hover:bg-white ${
              collapsed ? "justify-center" : "justify-start"
            }`}
            aria-label={
              collapsed ? t(m, "expandSidebar") : t(m, "collapseSidebar")
            }
            title={
              collapsed ? t(m, "expandSidebar") : t(m, "collapseSidebar")
            }
          >
            {collapsed ? (
              <>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                <span className="sr-only">{t(m, "expandSidebar")}</span>
              </>
            ) : (
              <>
                <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
                <span>{t(m, "collapseSidebar")}</span>
              </>
            )}
          </button>
        </aside>

        {open ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              type="button"
              className="absolute inset-0 bg-wewin-navy/40"
              aria-label="Close"
              onClick={() => setOpen(false)}
            />
            <aside className="wewin-sidebar-surface absolute inset-y-0 left-0 flex w-[min(100%,280px)] flex-col shadow-xl">
              <div className="flex items-center justify-between border-b border-wewin-border px-3 py-3">
                <p className="text-sm font-bold text-wewin-navy">Menu</p>
                <button
                  type="button"
                  className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/70"
                  onClick={() => setOpen(false)}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <SidebarBody compact={false} />
              </div>
            </aside>
          </div>
        ) : null}

        <main
          className={
            flush
              ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              : "min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-7"
          }
        >
          {flush ? (
            children
          ) : (
            <div className="mx-auto max-w-[1400px]">{children}</div>
          )}
        </main>
      </div>

      <ChangePasswordDialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        accountLabel={user.username}
      />
    </div>
  );
}
