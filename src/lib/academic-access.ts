export function canViewAcademic(role: string | null | undefined) {
  return role === "ADMIN" || role === "ACA";
}
