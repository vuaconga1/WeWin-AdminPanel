import { canViewAcademic } from "./academic-access";
import { canViewContracts, canViewSalePipeline, isPanelRole, isTeachingRole } from "./roles";
import { agentTeamsForRole, canAccessTelegramAgent } from "./wewin-agent-access";
import { canAccessZalo } from "./zalo-desk/access-client";

export type PageAccount = {
  role: string;
  campus?: string | null;
  workspaceAdmin?: boolean;
  hiddenPages?: string[];
  grantedPages?: string[];
};

type PageRule = { key: string; label: string; enabled: boolean; available: boolean };
export type PageGroup = { label: string; href: string; items: PageRule[] };

/** Defaults mirror the original sidebar. Extra grants are opt-in per rule. */
export function pageGroups(account: PageAccount): PageGroup[] {
  const { role, campus } = account;
  const admin = role === "ADMIN";
  const panel = isPanelRole(role);
  const general = panel && role !== "ACCOUNTANT";
  const operator = general && !isTeachingRole(role);
  const teams = agentTeamsForRole(role);
  const rule = (key: string, label: string, enabled: boolean, available = enabled) =>
    ({ key, label, enabled, available });
  return [
    { label: "Trang chủ", href: "/", items: [
      rule("home.placement", "Tổng quan", general),
      rule("home.chats", "Chat History", operator),
      rule("home.sale-pipeline", "Sale Pipeline", canViewSalePipeline(role)),
      rule("home.working-schedule", "Lịch làm việc", general),
    ] },
    { label: "L?p c?a t?i", href: "/my-classes", items: [rule("my-classes", "L?p c?a t?i", admin || role === "ACA" || isTeachingRole(role))] },
    { label: "Workspace", href: "/workspace", items: [
      rule("workspace.dashboard", "Tổng quan", operator),
      rule("workspace.projects", "Dự án", operator),
      rule("workspace.tasks", "Công việc", operator && (admin || !!account.workspaceAdmin), operator),
      rule("workspace.my-tasks", "Công việc của tôi", operator),
      rule("workspace.timeline", "Timeline", operator),
      rule("workspace.teams", "Team & nhân sự", admin || role === "OFFICE", operator),
    ] },
    { label: "Học vụ", href: "/academic", items: [rule("academic", "Học vụ", canViewAcademic(role), operator)] },
    { label: "Contracts", href: "/contracts", items: [
      rule("contracts.overview", "Tổng quan", canViewContracts(role)),
      rule("contracts.contracts", "Hợp đồng", canViewContracts(role)),
      rule("contracts.partners", "Đối tác", canViewContracts(role)),
    ] },
    { label: "IT Ticket", href: "/tickets", items: [
      rule("tickets.all", "Tổng quan", general),
      rule("tickets.bugs", "Bug Tickets", general),
      rule("tickets.features", "Tính năng mới", general),
      rule("tickets.archive", "Lưu trữ theo tháng", general),
    ] },
    { label: "Zalo", href: "/zalo", items: [
      rule("zalo.oa", "Zalo OA", canAccessZalo(role)),
      rule("zalo.xvnt", "Zalo XVNT", admin || (role === "OFFICE" && campus === "XVNT")),
      rule("zalo.ntl", "Zalo NTL", admin || (role === "OFFICE" && campus === "NTL")),
    ] },
    { label: "WeWIN Agent", href: "/wewin-agent", items: [
      rule("agent.telegram", "Telegram", canAccessTelegramAgent(role)),
      rule("agent.ACA", "GPT Học vụ", teams.includes("ACA")),
      rule("agent.MARKETING", "GPT Marketing", teams.includes("MARKETING")),
      rule("agent.SALE", "GPT Sale", teams.includes("SALE")),
    ] },
    { label: "Tài khoản", href: "/admin/accounts", items: [rule("accounts", "Tài khoản", admin)] },
    { label: "Nhật ký", href: "/admin", items: [rule("logs", "Nhật ký", admin)] },
    { label: "IELTS", href: "/p/ielts", items: [
      rule("ielts.ielts", "IELTS", operator), rule("ielts.cambridge", "Placement Test", operator),
    ] },
    { label: "Cambridge", href: "/p/exam", items: [rule("exam", "Cambridge", operator)] },
    { label: "TOEIC", href: "/p/toeic", items: [rule("toeic", "TOEIC", operator)] },
    { label: "VSTEP", href: "/p/vstep", items: [rule("vstep", "VSTEP", operator)] },
    { label: "DailyTalk", href: "/p/dailytalk", items: [
      rule("dailytalk.overview", "Tổng quan", operator),
      rule("dailytalk.learners", "Học viên", operator),
      rule("dailytalk.staff", "Nhân sự", operator),
      rule("dailytalk.activity", "Nhật ký", operator),
    ] },
    { label: "Chinese", href: "/p/chinese", items: [rule("chinese", "Chinese", operator)] },
  ];
}

export function effectivePages(account: PageAccount) {
  return pageGroups(account).flatMap(group => group.items)
    .filter(item => item.available && !account.hiddenPages?.includes(item.key)
      && (item.enabled || account.grantedPages?.includes(item.key)))
    .map(item => item.key);
}

type Viewer = { pages?: string[] };
export function canSee(user: Viewer, key: string) {
  return !!user.pages?.some(page => page === key || page.startsWith(key + "."));
}

export function tabsFor(user: Viewer, group: string) {
  const prefix = group + ".";
  return (user.pages ?? []).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
}

export function productKey(product: string) {
  return product === "ielts" || product === "cambridge" ? "ielts." + product : product;
}

export function pageKey(path: string) {
  const [bare, query] = path.split("?");
  if (bare === "/") return "home";
  if (bare === "/admin/accounts" || bare.startsWith("/admin/accounts/")) return "accounts";
  if (bare === "/admin") return "logs";
  if (bare === "/working-schedule") return "home.working-schedule";
  if (bare === "/wewin-agent") return "agent";
  if (bare.startsWith("/p/")) {
    const [, , product, detail] = bare.split("/");
    if (product === "ielts" && !detail) {
      return new URLSearchParams(query).get("tab") === "cambridge" ? "ielts.cambridge" : "ielts";
    }
    return productKey(product);
  }
  if (bare === "/my-classes" || bare.startsWith("/my-classes/")) return "my-classes";
  return bare.slice(1);
}

export function firstPage(user: Viewer & { role: string }) {
  const group = pageGroups(user).find(g => g.items.some(item => canSee(user, item.key)));
  if (!group || group.href === "/") {
    return canSee(user, "home") ? "/?tab=" + tabsFor(user, "home")[0] : "/";
  }
  return group.href;
}
