"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  Briefcase,
  ClipboardList,
  FileText,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  MessageCircle,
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
  isTeachingRole,
} from "@/lib/roles";
import type { ProductId, ProductLink } from "@/lib/products";
import { getMessages, t } from "@/i18n/get-messages";
import { ChangePasswordDialog } from "@/components/change-password-dialog";
import { SidebarAvatar } from "@/components/sidebar-avatar";
import { PanelTaskNotifications } from "@/components/panel-task-notifications";
import { useInactivityLogout } from "@/hooks/use-inactivity-logout";
import {
  canAccessZalo,
  canAccessZaloCampusSlots,
} from "@/lib/zalo-desk/access-client";
import type { NoticeSlice, SidebarNotices } from "@/lib/sidebar-notices-types";
import { SIDEBAR_NOTICES_EVENT } from "@/lib/sidebar-notices-events";
import {
  cachedFetch,
  cancelPrefetchNav,
  invalidateCache,
  peekCache,
  prefetchNavData,
} from "@/lib/client-cache";

const SIDEBAR_NOTICES_CACHE_KEY = "/api/sidebar-notices";
const SIDEBAR_NOTICES_TTL_MS = 45_000;

type ActiveNav =
  | "home"
  | "working-schedule"
  | "academic"
  | "contracts"
  | "workspace"
  | "tickets"
  | "zalo"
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
  /** Centered slot in the navy site header (e.g. Zalo OA / XVNT / NTL tabs). */
  headerCenter?: React.ReactNode;
};

const NOTICE_POLL_MS = 60_000;

function navItemClass(active: boolean) {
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
function NoticeBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return (
    <span className="ml-auto inline-flex shrink-0" aria-hidden>
      <span className="grid min-w-[1.1rem] place-items-center rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-5 text-white">
        {label}
      </span>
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
  headerCenter,
}: Props) {
  const m = getMessages(locale);
  const [open, setOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [notices, setNotices] = useState<SidebarNotices | null>(() =>
    peekCache<SidebarNotices>(SIDEBAR_NOTICES_CACHE_KEY),
  );

  useInactivityLogout(true);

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

  const displayName = user.fullName || user.username;
  const isAdmin = isAdminRole(user.role);
  const isAca = isAcaRole(user.role);
  const isAccountant = isAccountantRole(user.role);
  const isLeader = isLeaderRole(user.role);
  const isTeacher = isTeacherRole(user.role);
  const isTa = isTaRole(user.role);
  const isTeaching = isTeachingRole(user.role);
  const showContracts = canViewContracts(user.role);
  const showZalo = canAccessZalo(user.role);
  const showZaloCampus = canAccessZaloCampusSlots(user.role);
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
  const navProducts = isAccountant || isTeaching ? [] : products;
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "A";

  // Return JSX from a helper — do not declare a nested component here.
  // Nested `function SidebarBody()` remounts the whole rail (and avatar
  // meta fetch) on every notices/state update.
  function renderNavItem(opts: {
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
        onMouseEnter={() => { if (!isTeaching) prefetchNavData(opts.href); }}
        onMouseLeave={() => cancelPrefetchNav(opts.href)}
        onFocus={() => { if (!isTeaching) prefetchNavData(opts.href); }}
        onBlur={() => cancelPrefetchNav(opts.href)}
        onClick={() => setOpen(false)}
        className={navItemClass(opts.itemActive)}
        title={title}
        aria-label={title}
      >
        <span className="relative shrink-0">{opts.icon}</span>
        <span className="min-w-0 flex-1 truncate">{opts.title}</span>
        <NoticeBadge count={count} />
      </Link>
    );
  }

  function renderSidebarBody() {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b border-wewin-border/70 px-1 pb-3 pt-2">
          <div className="flex items-center gap-3">
            <SidebarAvatar
              initials={initials}
              changeLabel={t(m, "changeAvatar")}
              compact={false}
            />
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
          </div>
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
        </div>

        <nav className="mt-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-3">
          {renderNavItem({
            href: homeHref,
            itemActive: active === "home",
            title: isAccountant ? t(m, "navSalePipeline") : t(m, "navHome"),
            icon: <ClipboardList className="h-4 w-4 shrink-0" aria-hidden />,
          })}
          {isTeaching
            ? renderNavItem({ href: "/working-schedule", itemActive: active === "working-schedule", title: "Lịch làm việc", icon: <Briefcase className="h-4 w-4" aria-hidden /> })
            : null}
          {!isAccountant && !isTeaching
            ? renderNavItem({
                href: "/workspace",
                itemActive: active === "workspace",
                title: t(m, "navWorkspace"),
                icon: <Briefcase className="h-4 w-4 shrink-0" aria-hidden />,
                notice: notices?.workspace,
                noticeKind: "workspace",
              })
            : null}
          {!isAccountant && (isAdmin || isAca || isLeader || isTeaching)
            ? renderNavItem({
                href: "/academic",
                itemActive: active === "academic",
                title: t(m, "navAcademic"),
                icon: <BookOpen className="h-4 w-4 shrink-0" aria-hidden />,
              })
            : null}
          {showContracts
            ? renderNavItem({
                href: "/contracts",
                itemActive: active === "contracts",
                title: t(m, "navContracts"),
                icon: <FileText className="h-4 w-4 shrink-0" aria-hidden />,
              })
            : null}
          {!isAccountant
            ? renderNavItem({
                href: "/tickets",
                itemActive: active === "tickets",
                title: t(m, "navTickets"),
                icon: <Ticket className="h-4 w-4 shrink-0" aria-hidden />,
                notice: notices?.tickets,
                noticeKind: "tickets",
              })
            : null}
          {showZalo
            ? renderNavItem({
                href: showZaloCampus ? "/zalo?tab=xvnt" : "/zalo?tab=oa",
                itemActive:
                  active === "zalo" ||
                  active === "zalo-oa" ||
                  active === "zalo-desk",
                title: t(m, "navZalo"),
                icon: (
                  <MessageCircle className="h-4 w-4 shrink-0" aria-hidden />
                ),
                notice: notices
                  ? {
                      work: 0,
                      news: notices.zaloDesk + notices.zaloOa,
                    }
                  : undefined,
                noticeKind: "zalo",
              })
            : null}

          {isAdmin ? (
            <>
              {renderNavItem({
                href: "/admin/accounts",
                itemActive: active === "admin-accounts",
                title: t(m, "navAdminAccounts"),
                icon: <Users className="h-4 w-4 shrink-0" aria-hidden />,
              })}
              {renderNavItem({
                href: "/admin",
                itemActive: active === "admin",
                title: t(m, "navAdminLogs"),
                icon: <Shield className="h-4 w-4 shrink-0" aria-hidden />,
              })}
            </>
          ) : null}

          {!isAccountant && !isTeaching ? (
            <p className="mx-3 mt-4 mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
              {t(m, "navAdminProducts")}
            </p>
          ) : null}

          {navProducts.map((p) => {
            const label = locale === "en" ? p.nameEn : p.nameVi;
            return renderNavItem({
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
    <div
      className={`flex flex-col ${
        flush ? "h-dvh overflow-hidden" : "min-h-screen"
      }`}
    >
      <header className="wewin-site-header sticky top-0 z-40 shrink-0 border-b border-white/10 bg-wewin-navy text-white">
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

          <div className="flex min-w-0 flex-1 items-center justify-center px-2">
            {headerCenter}
          </div>

          {!isTeaching ? <PanelTaskNotifications /> : null}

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
        className={`flex min-h-0 flex-1 overflow-hidden ${
          flush ? "h-[calc(100dvh-4rem)] max-h-[calc(100dvh-4rem)]" : ""
        }`}
      >
        <aside className="wewin-sidebar-rail wewin-sidebar-surface sticky top-16 z-30 hidden h-[calc(100vh-4rem)] shrink-0 flex-col lg:flex">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-3 pt-0">
            {renderSidebarBody()}
          </div>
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
                {renderSidebarBody()}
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
