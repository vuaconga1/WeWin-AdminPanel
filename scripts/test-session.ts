import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { decodeSession } from "../src/lib/session";
import { canViewContracts, canViewSalePipeline, isPanelRole, isTeachingAllowedPath, isTeachingRole } from "../src/lib/roles";

const testSecret = "wewin-teaching-access-test-secret";
process.env.SESSION_SECRET = testSecret;

function tokenFor(role: string, extra = {}) {
  const body = Buffer.from(JSON.stringify({ id: "session-test-user", username: "session-test", role, exp: Date.now() + 10 * 60_000, ...extra })).toString("base64url");
  return `${body}.${createHmac("sha256", testSecret).update(body).digest("base64url")}`;
}

async function main() {
  for (const role of ["TEACHER", "TA"]) {
    assert.equal(decodeSession(tokenFor(role))?.role, role);
    assert.equal(isPanelRole(role), true);
    assert.equal(isTeachingRole(role), true);
    assert.equal(canViewSalePipeline(role), false);
    assert.equal(canViewContracts(role), false);
  }
  assert.equal(decodeSession(tokenFor("TEACHER", { exp: Date.now() - 1 })), null);
  const token = tokenFor("TA");
  const tamperedBody = Buffer.from(JSON.stringify({ id: "session-test-user", username: "session-test", role: "ADMIN" })).toString("base64url");
  assert.equal(decodeSession(`${tamperedBody}.${token.split(".")[1]}`), null);
  assert.equal(decodeSession("invalid"), null);
  for (const path of ["/", "/my-classes", "/my-classes/NTL-WW00101", "/workspace", "/wework", "/working-schedule", "/tickets", "/tickets?tab=bugs"]) assert.equal(isTeachingAllowedPath(path), true, path);
  for (const path of ["/academic","/my-classes-other","/my-classes/../academic"]) assert.equal(isTeachingAllowedPath(path), false);
  for (const path of ["/contracts", "/admin", "/p/ielts", "/zalo", "/classes", "/classes-other", "//example.com"]) assert.equal(isTeachingAllowedPath(path), false, path);
  for (const role of ["ADMIN", "OFFICE", "ACA", "MARKETING", "LEADER", "ACCOUNTANT"]) {
    assert.equal(isPanelRole(role), true);
    assert.equal(isTeachingRole(role), false);
  }
  assert.equal(decodeSession(tokenFor("MARKETING"))?.role, "MARKETING");
  assert.equal(canViewSalePipeline("MARKETING"), false);
  assert.equal(canViewContracts("MARKETING"), false);
  console.log("Session signatures, expiry and teaching role policy passed.");

  const base = process.env.SESSION_TEST_BASE_URL;
  if (!base) return;
  for (const role of ["TEACHER", "TA"]) {
    const headers = { Cookie: `wewin_session=${tokenFor(role)}` };
    const home = await fetch(base, { headers });
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.ok(!html.includes("Chat History"));
    const sidebar = html.match(/<nav class="mt-2[\s\S]*?<\/nav>/)?.[0];
    assert.ok(sidebar, "Sidebar rendered");
    const links = [...sidebar.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, ["/", "/my-classes", "/working-schedule", "/workspace", "/wework", "/tickets"]);
    const legacy = await fetch(base + "/?tab=working-schedule", { headers, redirect: "manual" });
    if (legacy.status === 200) assert.match(await legacy.text(), /url=\/working-schedule/);
    else assert.equal(legacy.headers.get("location"),"/working-schedule");
    for (const path of ["/academic", "/contracts", "/classes", "/p/ielts", "/zalo", "/admin"]) {
      const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
      if (path === "/classes" && response.status === 404) continue; // No legacy route on current main.
      if (response.status === 200) {
        // Next.js can stream the loading boundary before the guard redirects.
        const body = await response.text();
        assert.ok(body.includes('http-equiv="refresh"') && body.includes('url=/'), `${role} ${path}: expected streamed redirect`);
      } else {
        assert.ok([302, 307].includes(response.status), `${role} ${path}: ${response.status}`);
        assert.ok(response.headers.get("location")?.startsWith("/"));
      }
    }
    for (const path of ["/api/placement", "/api/dailytalk-admin", "/api/toeic-attempts", "/api/exam-attempts", "/api/vstep-attempts", "/api/sso/embed", "/api/sso/attempt", "/api/cambridge-sso", "/api/admin/hub/fastbots-chats"]) {
      const response = await fetch(`${base}${path}`, { headers, redirect: "manual" });
      assert.equal(response.status, 403, `${role} ${path}`);
    }
    for (const path of ["/admin/academic/view", "/api/admin/academic"]) {
      assert.equal((await fetch(base + path, {headers})).status,403);
    }
    for (const path of ["/my-classes", "/workspace", "/wework", "/api/workspace/board", "/api/wework/bootstrap", "/working-schedule", "/tickets", "/admin/working-schedule/view"]) {
      const response = await fetch(`${base}${path}`, { headers });
      assert.equal(response.status, 200, `${role} ${path}`);
      await response.text();
    }
    // Invalid input reaches feature validation, proving these guards permit GV/TA
    // without writing records or depending on a running database.
    const tickets = await fetch(`${base}/api/tickets/bugs?page=0`, { headers });
    assert.equal(tickets.status, 400, `${role} may access ticket validation`);
    const password = await fetch(`${base}/api/account/password`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}",
    });
    assert.equal(password.status, 400, `${role} may access own password validation`);
    console.log(`${role}: exact menu, allowed pages and forbidden pages/APIs passed.`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
