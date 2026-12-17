// Run: node --conditions=react-server --import tsx scripts/test-wewin-agent.ts
import assert from "node:assert/strict";
import { agentTeamsForRole, canAccessTelegramAgent, canAccessWeWinAgent } from "../src/lib/wewin-agent-access";
import { agentLaunchUrl, getWeWinAgentConfig } from "../src/lib/wewin-agent-config";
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
  assert.deepEqual(getWeWinAgentConfig({ pages: [] }), { telegram: null, teams: [] });
  for (const [role, teams] of Object.entries(expected)) {
    const config = getWeWinAgentConfig(role);
    assert.deepEqual(config.teams.map(team => team.id), teams);
    assert.equal(config.telegram !== null, role === "ADMIN" || role === "ACA");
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
