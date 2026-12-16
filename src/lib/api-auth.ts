import { isTeachingRole } from "@/lib/roles";
import {
  canViewSalePipeline,
  getSessionUser,
  isAdminRole,
  isPanelRole,
  type SessionUser,
} from "@/lib/session";

/** Teaching roles must be explicitly enabled by a permitted feature. */
export async function requirePanelApi(options: { allowTeaching?: boolean } = {}): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if (!isPanelRole(user.role) || (isTeachingRole(user.role) && !options.allowTeaching)) {
    return { ok: false, status: 403, code: "FORBIDDEN_ROLE" };
  }
  return { ok: true, user };
}

export async function requireAdminApi(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if (!isAdminRole(user.role)) {
    return { ok: false, status: 403, code: "ADMIN_REQUIRED" };
  }
  return { ok: true, user };
}

/** Sale Pipeline API — ADMIN / OFFICE / ACCOUNTANT / LEADER; ACA / TEACHER / TA rejected. */
export async function requireSalePipelineApi(): Promise<
  | { ok: true; user: SessionUser }
  | { ok: false; status: 401 | 403; code: string }
> {
  const user = await getSessionUser();
  if (!user) return { ok: false, status: 401, code: "LOGIN_REQUIRED" };
  if (!canViewSalePipeline(user.role)) {
    return { ok: false, status: 403, code: "SALE_PIPELINE_FORBIDDEN" };
  }
  return { ok: true, user };
}
