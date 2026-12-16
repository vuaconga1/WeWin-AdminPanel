/** Client-safe team policy. OFFICE is the Sale team; ADMIN sees every team. */
export const AGENT_TEAMS = ["ACA", "MARKETING", "SALE"] as const;
export type AgentTeam = (typeof AGENT_TEAMS)[number];

export function agentTeamsForRole(role: string | null | undefined): AgentTeam[] {
  if (role === "ADMIN") return [...AGENT_TEAMS];
  if (role === "ACA") return ["ACA"];
  if (role === "MARKETING") return ["MARKETING"];
  if (role === "OFFICE") return ["SALE"];
  return [];
}

export function canAccessWeWinAgent(role: string | null | undefined): boolean {
  return agentTeamsForRole(role).length > 0;
}

export function canAccessTelegramAgent(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "ACA";
}
