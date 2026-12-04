import { redirect } from "next/navigation";
import { getSessionUser, isAdminRole, isPanelRole } from "@/lib/session";

/**
 * Guard RSC pages for panel operators (ADMIN + OFFICE + ACA).
 * Unauthenticated users go to local /login.
 */
export async function requirePanelPage(returnPath: string) {
  const user = await getSessionUser();
  if (user && isPanelRole(user.role)) {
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
 * OFFICE and ACA are sent back to home.
 */
export async function requireAdminPage(returnPath: string) {
  const user = await getSessionUser();
  if (user && isAdminRole(user.role)) {
    return user;
  }

  if (user && isPanelRole(user.role)) {
    redirect("/?error=ADMIN_REQUIRED");
  }

  const path = returnPath.startsWith("/") ? returnPath : `/${returnPath}`;
  const next = encodeURIComponent(path);
  redirect(`/login?next=${next}`);
}
