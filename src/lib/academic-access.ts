import { isAdminRole, isAcaRole, isLeaderRole } from "@/lib/roles";

export function canViewAcademic(role: string | null | undefined) {
  return (
    isAdminRole(role) ||
    isAcaRole(role) ||
    isLeaderRole(role)
  );
}
