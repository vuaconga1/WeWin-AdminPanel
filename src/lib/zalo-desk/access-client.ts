/** Client-safe Zalo / Zalo Desk role helpers (no server-only / DB). */

/** Zalo OA + sidebar entry: ADMIN and OFFICE only. */
export function canAccessZalo(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "OFFICE";
}

/** Personal / campus Desk nick sessions. */
export function canAccessZaloDesk(role: string | null | undefined): boolean {
  return canAccessZalo(role);
}

/** Shared campus slots (Zalo XVNT / Zalo NTL tabs) — ADMIN only. */
export function canAccessZaloCampusSlots(
  role: string | null | undefined,
): boolean {
  return role === "ADMIN";
}

/** OFFICE personal Desk tab (own nicks only via grants). */
export function canAccessZaloPersonalDesk(
  role: string | null | undefined,
): boolean {
  return role === "OFFICE";
}

export function canManageZaloDeskGrants(role: string | null | undefined): boolean {
  return role === "ADMIN";
}
