import { canSee, firstPage, pageKey } from "@/lib/page-access";
import { redirect } from "next/navigation";
import { isTeachingRole, isTeachingAllowedPath } from "@/lib/roles";
import {
  defaultHomePath,
  getSessionUser,
  isAccountantAllowedPath,
  isAccountantRole,
  isAdminRole,
  isPanelRole,
} from "@/lib/session";

/**
 * Guard RSC pages for panel operators.
 * Unauthenticated users go to local /login.
 * ACCOUNTANT is limited to Sale Pipeline home and Contracts.
 * TEACHER / TA are limited to overview, class directory, schedule and tickets.
 */
export async function requirePanelPage(returnPath: string) {
  const user = await getSessionUser();
  if (user && isPanelRole(user.role)) {
    if (isTeachingRole(user.role) && !isTeachingAllowedPath(returnPath)) {
      redirect(defaultHomePath(user.role));
    }
    if (
      isAccountantRole(user.role) &&
      !isAccountantAllowedPath(returnPath)
    ) {
      redirect(defaultHomePath(user.role));
    }
    if (!canSee(user, pageKey(returnPath)) && !(returnPath === "/" && !user.pages?.length)) {
      redirect(firstPage(user));
    }
    return user;
  }

  const path = returnPath.startsWith("/") ? returnPath : `/${returnPath}`;
  const next = encodeURIComponent(path);

  if (user && !isPanelRole(user.role)) {
    redirect(`/login?next=${next}&error=FORBIDDEN_ROLE`);
  }

  redirect(`/login?next=${next}`);
}

/**
 * Admin-only RSC guard (logs / account audit).
 * Other panel roles are sent back to their home.
 */
export async function requireAdminPage(returnPath: string) {
  const user = await getSessionUser();
  if (user && isAdminRole(user.role)) {
    if (!canSee(user, pageKey(returnPath))) {
      redirect(firstPage(user));
    }
    return user;
  }

  if (user && isPanelRole(user.role)) {
    const home = defaultHomePath(user.role);
    const sep = home.includes("?") ? "&" : "?";
    redirect(`${home}${sep}error=ADMIN_REQUIRED`);
  }

  const path = returnPath.startsWith("/") ? returnPath : `/${returnPath}`;
  const next = encodeURIComponent(path);
  redirect(`/login?next=${next}`);
}
