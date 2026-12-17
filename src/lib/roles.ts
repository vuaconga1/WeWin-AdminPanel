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

/** Accountant — Sale Pipeline only. */
export function isAccountantRole(role: string | null | undefined): boolean {
  return role === "ACCOUNTANT";
}

/** Leader — full panel except /admin and /admin/accounts. */
export function isLeaderRole(role: string | null | undefined): boolean {
  return role === "LEADER";
}

/** Teacher — dashboard overview, assigned classes, schedule and IT Tickets. */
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
    bare === "/working-schedule" ||
    bare === "/tickets"
  );
}

/** Roles that sync into Workspace HR directory (non-admin operators). */
export function isHrDirectoryRole(role: string | null | undefined): boolean {
  return (
    role === "OFFICE" ||
    role === "ACA" ||
    role === "MARKETING" ||
    role === "ACCOUNTANT" ||
    role === "LEADER"
  );
}

/** Non-admin panel roles never land on /admin* after login. */
export function isNonAdminPanelRole(role: string | null | undefined): boolean {
  return isPanelRole(role) && !isAdminRole(role);
}

/** Sale Pipeline: ADMIN, OFFICE, ACCOUNTANT, LEADER. ACA / TEACHER / TA never see it. */
export function canViewSalePipeline(role: string | null | undefined): boolean {
  return (
    role === "ADMIN" ||
    role === "OFFICE" ||
    role === "ACCOUNTANT" ||
    role === "LEADER"
  );
}

/** Contracts: ADMIN, OFFICE, ACCOUNTANT only. */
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

/** Accountant may only use home (Sale Pipeline) and Contracts. */
export function isAccountantAllowedPath(path: string): boolean {
  const bare = path.split("?")[0] || "/";
  return (
    bare === "/" ||
    bare.startsWith("/admin/sale-pipeline") ||
    bare === "/contracts" ||
    bare.startsWith("/contracts/")
  );
}
