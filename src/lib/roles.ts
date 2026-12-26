/** Pure role helpers — safe for client and server. */

/** Full admin — logs & account audit page. */
export function isAdminRole(role: string | null | undefined): boolean {
  return role === "ADMIN";
}

/** Panel operators that may sign in. */
export function isPanelRole(role: string | null | undefined): boolean {
  return (
    role === "ADMIN" ||
    role === "OFFICE" ||
    role === "ACA" ||
    role === "MARKETING" ||
    role === "ACCOUNTANT" ||
    role === "LEADER" ||
    role === "TEACHER" ||
    role === "TA"
  );
}

/** Office operators (Sale team, formerly STAFF). */
export function isOfficeRole(role: string | null | undefined): boolean {
  return role === "OFFICE";
}

/** Academic operators — panel access without Sale Pipeline / /admin / /accounts. */
export function isAcaRole(role: string | null | undefined): boolean {
  return role === "ACA";
}

/** Accountant — Sale Pipeline, Contracts and Workspace. */
export function isAccountantRole(role: string | null | undefined): boolean {
  return role === "ACCOUNTANT";
}

/** Leader — full panel except /admin and /admin/accounts. */
export function isLeaderRole(role: string | null | undefined): boolean {
  return role === "LEADER";
}

/** Teacher — dashboard overview, assigned classes, Workspace, schedule and IT Tickets. */
export function isTeacherRole(role: string | null | undefined): boolean {
  return role === "TEACHER";
}

/** Teaching assistant — same panel scope as teachers. */
export function isTaRole(role: string | null | undefined): boolean {
  return role === "TA";
}

export function isTeachingRole(role: string | null | undefined): boolean {
  return isTeacherRole(role) || isTaRole(role);
}

/** Shared by page guards and the post-login redirect. */
export function isTeachingAllowedPath(path: string): boolean {
  const bare = path.split("?")[0];
  return (
    bare === "/" ||
    bare === "/my-classes" ||
    /^\/my-classes\/[a-zA-Z0-9_-]+$/.test(bare) ||
    bare === "/workspace" ||
    bare === "/wework" ||
    bare === "/working-schedule" ||
    bare === "/tickets"
  );
}

/** Every panel account has a matching Workspace HR directory entry. */
export function isHrDirectoryRole(role: string | null | undefined): boolean {
  return isPanelRole(role);
}

/** Whether the account has a non-admin panel role (page grants are separate). */
export function isNonAdminPanelRole(role: string | null | undefined): boolean {
  return isPanelRole(role) && !isAdminRole(role);
}

/** Sale Pipeline role defaults; explicit page grants are evaluated separately. */
export function canViewSalePipeline(role: string | null | undefined): boolean {
  return (
    role === "ADMIN" ||
    role === "OFFICE" ||
    role === "ACCOUNTANT" ||
    role === "LEADER"
  );
}

/** Contracts role defaults; explicit page grants are evaluated separately. */
export function canViewContracts(role: string | null | undefined): boolean {
  return (
    role === "ADMIN" || role === "OFFICE" || role === "ACCOUNTANT"
  );
}

/** Default landing path after login / forbidden redirects. */
export function defaultHomePath(role: string | null | undefined): string {
  if (isAccountantRole(role)) return "/?tab=sale-pipeline";
  return "/";
}

/** Accountant defaults include home (Sale Pipeline), Workspace and Contracts. */
export function isAccountantAllowedPath(path: string): boolean {
  const bare = path.split("?")[0] || "/";
  return (
    bare === "/" ||
    bare.startsWith("/admin/sale-pipeline") ||
    bare === "/workspace" ||
    bare === "/wework" ||
    bare === "/contracts" ||
    bare.startsWith("/contracts/")
  );
}
