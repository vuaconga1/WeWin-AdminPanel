/** Client-safe Zalo Desk role helpers (no server-only / DB). */

export function canAccessZaloDesk(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "OFFICE" || role === "LEADER";
}

export function canManageZaloDeskGrants(role: string | null | undefined): boolean {
  return role === "ADMIN";
}
