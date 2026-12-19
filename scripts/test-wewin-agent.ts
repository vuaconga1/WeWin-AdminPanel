// Run: node --conditions=react-server --import tsx scripts/test-wewin-agent.ts
import assert from "node:assert/strict";
import { agentTeamsForRole, canAccessPublicAiAgent, canAccessTelegramAgent, canAccessWeWinAgent, parseAgentHubTab } from "../src/lib/wewin-agent-access";
import { agentLaunchUrl, CLAUDE_WEB_URL, GEMINI_WEB_URL, getWeWinAgentConfig } from "../src/lib/wewin-agent-config";
import { canViewContracts, canViewSalePipeline, isHrDirectoryRole, isPanelRole } from "../src/lib/roles";
import { canAccessZalo } from "../src/lib/zalo-desk/access-client";
import { adminRoleSchema, listAdminUsersQuerySchema, updateAdminUserSchema } from "../src/lib/admin-users/schemas";

const expected = { ADMIN: ["ACA", "MARKETING", "SALE"], ACA: ["ACA"], MARKETING: ["MARKETING"], OFFICE: ["SALE"] };
for (const [role, teams] of Object.entries(expected)) {
  assert.deepEqual(agentTeamsForRole(role), teams);
  assert.equal(canAccessWeWinAgent(role), true);
}
for (const role of ["LEADER", "TEACHER", "TA", "ACCOUNTANT", "UNKNOWN"]) {
  assert.deepEqual(agentTeamsForRole(role), []);
  assert.equal(canAccessWeWinAgent(role), false);
}
assert.equal(canAccessTelegramAgent("ACA"), true);
assert.equal(canAccessTelegramAgent("ADMIN"), true);
assert.equal(canAccessTelegramAgent("MARKETING"), false);
assert.equal(canAccessTelegramAgent("OFFICE"), false);
assert.equal(canAccessPublicAiAgent("ACA"), true);
assert.equal(canAccessPublicAiAgent("ADMIN"), true);
assert.equal(canAccessPublicAiAgent("MARKETING"), true);
assert.equal(canAccessPublicAiAgent("OFFICE"), true);
assert.equal(canAccessPublicAiAgent("TEACHER"), false);
assert.equal(parseAgentHubTab("claude", { telegram: false, gpt: true, claude: true, gemini: true }), "claude");
assert.equal(parseAgentHubTab("gemini", { telegram: true, gpt: true, claude: true, gemini: false }), "telegram");
assert.equal(parseAgentHubTab("nope", { telegram: false, gpt: false, claude: true, gemini: true }), "claude");
assert.equal(isPanelRole("MARKETING"), true);
assert.equal(isHrDirectoryRole("MARKETING"), true);
assert.equal(canViewSalePipeline("MARKETING"), false);
assert.equal(canViewContracts("MARKETING"), false);
assert.equal(canAccessZalo("MARKETING"), false);
assert.equal(canViewSalePipeline("OFFICE"), true);
assert.equal(canAccessZalo("OFFICE"), true);
assert.equal(adminRoleSchema.parse("MARKETING"), "MARKETING");
assert.equal(listAdminUsersQuerySchema.parse({ role: "MARKETING" }).role, "MARKETING");
assert.equal(updateAdminUserSchema.parse({ role: "MARKETING" }).role, "MARKETING");
for (const channel of ["telegram", "chatgpt"] as const) {
  for (const url of [undefined, "", "javascript:alert(1)", "http://t.me/wewin_bot", "https://evil.example/g/g-abc", "https://t.me.evil.example/wewin_bot", "https://user:pass@chatgpt.com/g/g-abc", "https://chatgpt.com:444/g/g-abc"]) {
    assert.equal(agentLaunchUrl(url, channel), null, String(url));
  }
}
assert.equal(agentLaunchUrl("https://t.me/wewin_bot", "telegram"), "https://t.me/wewin_bot");
assert.equal(agentLaunchUrl("https://chatgpt.com/g/g-wewin-aca", "chatgpt"), "https://chatgpt.com/g/g-wewin-aca");
assert.equal(agentLaunchUrl("https://chat.openai.com/g/g-wewin-aca", "chatgpt"), "https://chat.openai.com/g/g-wewin-aca");
assert.equal(agentLaunchUrl("https://chatgpt.com/c/someone-elses-chat", "chatgpt"), null);
assert.equal(agentLaunchUrl(CLAUDE_WEB_URL, "claude"), "https://claude.ai/");
assert.equal(agentLaunchUrl("https://claude.ai/new", "claude"), "https://claude.ai/new");
assert.equal(agentLaunchUrl("https://evil.example/", "claude"), null);
assert.equal(agentLaunchUrl("https://claude.ai/chat/abc", "claude"), null);
assert.equal(agentLaunchUrl(GEMINI_WEB_URL, "gemini"), "https://gemini.google.com/app");
assert.equal(agentLaunchUrl("https://gemini.google.com/", "gemini"), "https://gemini.google.com/");
assert.equal(agentLaunchUrl("https://accounts.google.com/", "gemini"), null);

const keys = ["WEWIN_AGENT_TELEGRAM_URL", "WEWIN_AGENT_ACA_CHATGPT_URL", "WEWIN_AGENT_MARKETING_CHATGPT_URL", "WEWIN_AGENT_SALE_CHATGPT_URL"];
const saved = keys.map(key => process.env[key]);
try {
  process.env.WEWIN_AGENT_TELEGRAM_URL = "https://t.me/wewin_bot";
  process.env.WEWIN_AGENT_ACA_CHATGPT_URL = "https://chatgpt.com/g/g-wewin-aca";
  process.env.WEWIN_AGENT_MARKETING_CHATGPT_URL = "https://chatgpt.com/g/g-wewin-marketing";
  process.env.WEWIN_AGENT_SALE_CHATGPT_URL = "https://chatgpt.com/g/g-wewin-sale";
  const granted = getWeWinAgentConfig({ pages: ["agent.telegram", "agent.ACA", "agent.MARKETING"] });
  assert.ok(granted.telegram);
  assert.deepEqual(granted.teams.map(team => team.id), ["ACA", "MARKETING"]);
  assert.equal(JSON.stringify(granted).includes("g-wewin-sale"), false);
  assert.equal(granted.claude, null);
  assert.equal(granted.gemini, null);
  assert.deepEqual(getWeWinAgentConfig({ pages: [] }), { telegram: null, teams: [], claude: null, gemini: null });
  const publicAi = getWeWinAgentConfig({ pages: ["agent.claude", "agent.gemini"] });
  assert.equal(publicAi.claude?.url, "https://claude.ai/");
  assert.equal(publicAi.gemini?.url, "https://gemini.google.com/app");
  assert.equal(publicAi.telegram, null);
  assert.deepEqual(publicAi.teams, []);
  for (const [role, teams] of Object.entries(expected)) {
    const config = getWeWinAgentConfig(role);
    assert.deepEqual(config.teams.map(team => team.id), teams);
    assert.equal(config.telegram !== null, role === "ADMIN" || role === "ACA");
    assert.equal(config.claude?.url, "https://claude.ai/");
    assert.equal(config.gemini?.url, "https://gemini.google.com/app");
    for (const team of ["ACA", "MARKETING", "SALE"]) {
      assert.equal(JSON.stringify(config).includes(`g-wewin-${team.toLowerCase()}`), teams.includes(team), `${role}: ${team} URL visibility`);
    }
  }
  process.env.WEWIN_AGENT_MARKETING_CHATGPT_URL = "https://malicious.example";
  assert.equal(getWeWinAgentConfig("MARKETING").teams[0].url, null);
  delete process.env.WEWIN_AGENT_TELEGRAM_URL;
  assert.equal(getWeWinAgentConfig("ACA").telegram?.url, null);
} finally {
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
}
console.log("Marketing role, admin account validation, team separation, Telegram scope and safe launch links passed.");
