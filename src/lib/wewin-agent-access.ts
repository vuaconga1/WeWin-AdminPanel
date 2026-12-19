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

/** Claude and Gemini web apps: same default audience as WeWIN Agent. */
export function canAccessPublicAiAgent(role: string | null | undefined): boolean {
  return canAccessWeWinAgent(role);
}

export const AGENT_HUB_TABS = ["telegram", "gpt", "claude", "gemini"] as const;
export type AgentHubTab = (typeof AGENT_HUB_TABS)[number];

export function parseAgentHubTab(
  raw: string | null | undefined,
  allowed: Record<AgentHubTab, boolean>,
): AgentHubTab | null {
  if (raw && (AGENT_HUB_TABS as readonly string[]).includes(raw) && allowed[raw as AgentHubTab]) {
    return raw as AgentHubTab;
  }
  return AGENT_HUB_TABS.find(tab => allowed[tab]) ?? null;
}
