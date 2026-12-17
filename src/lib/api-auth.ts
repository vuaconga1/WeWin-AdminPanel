import { canSee } from "@/lib/page-access";
import { isTeachingRole } from "@/lib/roles";
import {
  getSessionUser,
  isAdminRole,
  isPanelRole,
  type SessionUser,
} from "@/lib/session";

/** A named page uses current account permissions; unscoped teaching APIs still require opt-in. */
export async function requirePanelApi(options: { allowTeaching?: boolean; page?: string } = {}): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if ((options.page && !canSee(user, options.page)) || !isPanelRole(user.role) || (isTeachingRole(user.role) && !options.allowTeaching && !options.page)) {
    return { ok: false, status: 403, code: "FORBIDDEN_ROLE" };
  }
  return { ok: true, user };
}

export async function requireAdminApi(page: string): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if (!isAdminRole(user.role) || !canSee(user, page)) {
    return { ok: false, status: 403, code: "ADMIN_REQUIRED" };
  }
  return { ok: true, user };
}

/** Sale Pipeline uses the account's current page permission. */
export async function requireSalePipelineApi(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if (!isPanelRole(user.role) || !canSee(user, "home.sale-pipeline")) {
    return { ok: false, status: 403, code: "SALE_PIPELINE_FORBIDDEN" };
  }
  return { ok: true, user };
}
