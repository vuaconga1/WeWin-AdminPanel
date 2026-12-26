import { canViewAcademic } from "./academic-access";
import { canViewContracts, canViewSalePipeline, isPanelRole, isTeachingRole } from "./roles";
import { agentTeamsForRole, canAccessPublicAiAgent, canAccessTelegramAgent } from "./wewin-agent-access";
import { canAccessZalo } from "./zalo-desk/access-client";

export type PageAccount = {
  role: string;
  campus?: string | null;
  workspaceAdmin?: boolean;
  hiddenPages?: string[];
  grantedPages?: string[];
};

export const WRITE_ACTIONS = ["create", "update", "delete"] as const;
export type WriteAction = typeof WRITE_ACTIONS[number];
type PageRule = {
  key: string;
  label: string;
  enabled: boolean;
  available: boolean;
  actions: readonly WriteAction[];
};
export type PageGroup = { label: string; href: string; items: PageRule[] };

/** Roles define defaults; an admin may grant any page to a panel account. */
export function pageGroups(account: PageAccount): PageGroup[] {
  const { role, campus } = account;
  const admin = role === "ADMIN";
  const panel = isPanelRole(role);
  const general = panel && role !== "ACCOUNTANT";
  const operator = general && !isTeachingRole(role);
  const teams = agentTeamsForRole(role);
  const rule = (key: string, label: string, enabled: boolean, actions: readonly WriteAction[] = []) =>
    ({ key, label, enabled, available: panel, actions });
  const workspaceAdmin = admin || !!account.workspaceAdmin;
  return [
    { label: "Trang chủ", href: "/", items: [
      rule("home.placement", "Tổng quan", general),
      rule("home.sale-pipeline", "Sale Pipeline", canViewSalePipeline(role)),
      rule("home.working-schedule", "Lịch làm việc", general),
      rule("home.leave-schedule", "Lịch nghỉ", operator),
    ] },
    { label: "Lớp của tôi", href: "/my-classes", items: [rule("my-classes", "Lớp của tôi", admin || role === "ACA" || isTeachingRole(role),
      admin || role === "ACA" ? WRITE_ACTIONS : isTeachingRole(role) ? ["create", "update"] : [])] },
    { label: "Workspace", href: "/workspace", items: [
      rule("workspace.dashboard", "Tổng quan", operator),
      rule("workspace.projects", "Dự án", panel, ["create", "update"]),
      rule("workspace.tasks", "Công việc", panel, ["create", "update"]),
      rule("workspace.my-tasks", "Công việc của tôi", operator, ["update"]),
      rule("workspace.timeline", "Timeline", operator),
      rule("workspace.teams", "Team & nhân sự", admin || role === "OFFICE", workspaceAdmin ? WRITE_ACTIONS : ["update"]),
    ] },
    { label: "Quản lý công việc", href: "/wework", items: [
      rule("wework.my-tasks", "Công việc của tôi", panel, ["update"]),
      rule("wework.spaces", "Phòng ban / dự án", panel, ["create", "update", "delete"]),
      rule("wework.reports", "Báo cáo", panel),
      rule("wework.settings", "Thiết lập", admin, WRITE_ACTIONS),
    ] },
    { label: "Học vụ", href: "/academic", items: [rule("academic", "Học vụ", canViewAcademic(role))] },
    { label: "Contracts", href: "/contracts", items: [
      rule("contracts.overview", "Tổng quan", canViewContracts(role)),
      rule("contracts.contracts", "Hợp đồng", canViewContracts(role)),
      rule("contracts.partners", "Đối tác", canViewContracts(role)),
      rule("contracts.legal", "Tư vấn luật và hợp đồng", canViewContracts(role)),
    ] },
    { label: "IT Ticket", href: "/tickets", items: [
      rule("tickets.all", "Tổng quan", general),
      rule("tickets.bugs", "Bug Tickets", general, admin ? ["create", "update"] : ["create"]),
      rule("tickets.features", "Tính năng mới", general, admin ? WRITE_ACTIONS : []),
      rule("tickets.archive", "Lưu trữ theo tháng", general),
    ] },
    { label: "Chat", href: "/zalo", items: [
      rule("zalo.oa", "Zalo OA", canAccessZalo(role), admin ? ["create", "update"] : ["create"]),
      rule("zalo.xvnt", "Zalo XVNT", admin || (role === "OFFICE" && campus === "XVNT"), WRITE_ACTIONS),
      rule("zalo.ntl", "Zalo NTL", admin || (role === "OFFICE" && campus === "NTL"), WRITE_ACTIONS),
      rule("zalo.personal", "Zalo cá nhân", canAccessZalo(role), WRITE_ACTIONS),
      rule("zalo.messenger", "Messenger", canAccessZalo(role), WRITE_ACTIONS),
      rule("zalo.history", "Chat History", operator, ["update"]),
    ] },
    { label: "WeWIN Agent", href: "/wewin-agent", items: [
      rule("agent.telegram", "Telegram", canAccessTelegramAgent(role)),
      rule("agent.ACA", "GPT Học vụ", teams.includes("ACA")),
      rule("agent.MARKETING", "GPT Marketing", teams.includes("MARKETING")),
      rule("agent.SALE", "GPT Sale", teams.includes("SALE")),
      rule("agent.claude", "Claude", canAccessPublicAiAgent(role)),
      rule("agent.gemini", "Gemini", canAccessPublicAiAgent(role)),
    ] },
    { label: "Tài khoản", href: "/admin/accounts", items: [rule("accounts", "Tài khoản", admin, admin ? WRITE_ACTIONS : [])] },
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

function pageAliases(keys: string[] | undefined) {
  return (keys ?? []).map((key) => (key === "home.chats" ? "zalo.history" : key));
}

export function effectivePages(account: PageAccount, groups = pageGroups(account)) {
  const hidden = pageAliases(account.hiddenPages);
  const granted = pageAliases(account.grantedPages);
  return groups.flatMap(group => group.items)
    .filter(item => item.available && !hidden.includes(item.key)
      && (item.enabled || granted.includes(item.key)))
    .map(item => item.key);
}

export function writeKey(page: string, action: WriteAction) {
  return page + ":" + action;
}

export function availableWrites(groups: PageGroup[], pages: string[]) {
  return groups.flatMap(group => group.items)
    .filter(item => item.available && pages.includes(item.key))
    .flatMap(item => item.actions.map(action => writeKey(item.key, action)));
}

// Legacy accounts have no action exclusions. Only visible, supported actions can be enabled.
export function effectiveAccess(account: PageAccount) {
  const groups = pageGroups(account);
  const pages = effectivePages(account, groups);
  const hidden = pageAliases(account.hiddenPages);
  const writes = availableWrites(groups, pages).filter(key => !hidden.includes(key));
  return { pages, writes };
}

type Viewer = { pages?: string[]; writes?: string[] };
export function canWrite(user: Viewer, page: string, action: WriteAction) {
  return !!user.pages?.includes(page) && !!user.writes?.includes(writeKey(page, action));
}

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
