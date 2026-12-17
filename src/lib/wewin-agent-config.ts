import "server-only";
import { canSee } from "@/lib/page-access";
import { AGENT_TEAMS, agentTeamsForRole, canAccessTelegramAgent, type AgentTeam } from "@/lib/wewin-agent-access";

const TEAM_LABELS: Record<AgentTeam, string> = {
  ACA: "Học vụ (ACA)", MARKETING: "Marketing", SALE: "Sale (Office)",
};

/** Only direct Telegram bot links and custom GPT links may become launch actions. */
export function agentLaunchUrl(raw: string | undefined, channel: "telegram" | "chatgpt"): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (channel === "telegram") {
      if (url.hostname !== "t.me" || !/^\/[a-zA-Z0-9_]{5,32}\/?$/.test(url.pathname)) return null;
    } else if (!["chatgpt.com", "chat.openai.com"].includes(url.hostname) || !/^\/g\/g-[a-zA-Z0-9-]+\/?$/.test(url.pathname)) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** Filter on the server before serializing any other team's configured links. */
export function getWeWinAgentConfig(account: string | { pages?: string[] }) {
  const telegram = typeof account === "string" ? canAccessTelegramAgent(account) : canSee(account, "agent.telegram");
  const teams = typeof account === "string" ? agentTeamsForRole(account)
    : AGENT_TEAMS.filter(team => canSee(account, "agent." + team));
  return {
    telegram: telegram
      ? { url: agentLaunchUrl(process.env.WEWIN_AGENT_TELEGRAM_URL, "telegram") }
      : null,
    teams: teams.map(team => ({
      id: team,
      label: TEAM_LABELS[team],
      url: agentLaunchUrl(process.env[`WEWIN_AGENT_${team}_CHATGPT_URL`], "chatgpt"),
    })),
  };
}
