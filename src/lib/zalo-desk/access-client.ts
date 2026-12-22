/** Client-safe Zalo / Zalo Desk role helpers (no server-only / DB). */

/** Zalo OA + sidebar entry: ADMIN and OFFICE only. */
export function canAccessZalo(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "OFFICE";
}

/** Personal / campus Desk nick sessions. */
export function canAccessZaloDesk(role: string | null | undefined): boolean {
  return canAccessZalo(role);
}

/** Shared campus slots (Zalo XVNT / Zalo NTL tabs) — ADMIN and OFFICE (filtered by campus). */
export function canAccessZaloCampusSlots(
  role: string | null | undefined,
): boolean {
  return role === "ADMIN" || role === "OFFICE";
}

/** Personal Zalo nicks: ADMIN and OFFICE by default; extra grants still apply via page access. */
export function canAccessZaloPersonalDesk(
  role: string | null | undefined,
): boolean {
  return canAccessZalo(role);
}

export function canManageZaloDeskGrants(role: string | null | undefined): boolean {
  return role === "ADMIN";
}
