// Run against a local dev server: npx tsx scripts/test-page-grants.ts
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { io } from "socket.io-client";
import { effectivePages, pageGroups } from "../src/lib/page-access";

loadEnvConfig(process.cwd(), true);
const base = process.env.PAGE_GRANTS_TEST_BASE_URL || "http://localhost:3000";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env[key]!).hostname));
}
const db = new PrismaClient();
const keys = pageGroups({ role: "ADMIN" }).flatMap(group => group.items.map(item => item.key));
const identity = "page-grants-" + randomUUID();

function cookie(account: { id: string; username: string; role: string }) {
  const body = Buffer.from(JSON.stringify({ ...account, exp: Date.now() + 600_000 })).toString("base64url");
  const secret = process.env.SESSION_SECRET || "wewin-dev-session-secret-change-me";
  return "wewin_session=" + body + "." + createHmac("sha256", secret).update(body).digest("base64url");
}

async function request(path: string, session: string, init: RequestInit = {}) {
  return fetch(base + path, {
    ...init, redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/json", Cookie: session, ...init.headers },
  });
}

async function socketAllowed(path: string, session: string, allowed: boolean) {
  const socket = io(base, { path, transports: ["websocket"], extraHeaders: { Cookie: session },
    reconnection: false, autoConnect: false, timeout: 5000 });
  try {
    const connected = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket handshake timed out")), 8000);
      socket.once("connect", () => { clearTimeout(timer); resolve(true); });
      socket.once("connect_error", () => { clearTimeout(timer); resolve(false); });
      socket.connect();
    });
    assert.equal(connected, allowed, path);
  } finally { socket.disconnect(); }
}

async function main() {
  const admin = await db.adminUser.findFirst({
    where: { role: "ADMIN", NOT: { hiddenPages: { hasSome: ["accounts", "accounts:update"] } } },
    select: { id: true, username: true, role: true, updatedAt: true },
  });
  assert.ok(admin, "A local admin with account access is required");
  const adminSession = cookie(admin);
  const account = await db.adminUser.create({
    data: { username: identity, email: identity + "@example.com", passwordHash: "disabled-test-login", role: "OFFICE" },
    select: { id: true, username: true, role: true },
  });
  // Reuse this signed session throughout, including after role and grant changes.
  const session = cookie(account);
  const permissions = `/api/admin/users/${account.id}/permissions`;
  async function save(selected: string[], expected = 200, version?: string, writes?: string[]) {
    const current = await db.adminUser.findUniqueOrThrow({ where: { id: account.id }, select: { updatedAt: true } });
    const result = await request(permissions, adminSession, { method: "PUT", body: JSON.stringify({
      selected, writes, updatedAt: version ?? current.updatedAt.toISOString(),
    }) });
    assert.equal(result.status, expected, await result.text());
  }
  try {
    const locked = ["/api/admin/users", "/api/admin/auth-events", "/api/zalo-desk/accounts"];
    for (const path of locked) assert.equal((await request(path, session)).status, 403, path);
    await socketAllowed("/api/zalo-desk/realtime", session, false);
    await save([...keys, "unknown.permission"], 400);

    for (const role of ["OFFICE", "MARKETING", "TEACHER", "ACCOUNTANT"] as const) {
      await db.adminUser.update({ where: { id: account.id }, data: { role, hiddenPages: [], grantedPages: [] } });
      await save(keys);
      const current = await db.adminUser.findUniqueOrThrow({ where: { id: account.id },
        select: { role: true, hiddenPages: true, grantedPages: true, updatedAt: true } });
      assert.deepEqual(effectivePages(current), keys);
      for (const path of ["/api/admin/users?pageSize=1", "/api/admin/auth-events?pageSize=1", "/api/my-classes"]) {
        const response = await request(path, session);
        assert.equal(response.status, 200, `${role} ${path}: ${await response.text()}`);
      }
      for (const path of ["/admin/accounts", "/admin", "/academic", "/workspace", "/contracts", "/wewin-agent"]) {
        const response = await request(path, session);
        const html = await response.text();
        assert.equal(response.status, 200, role + " " + path);
        assert.ok(!html.includes('http-equiv="refresh"') && !/"digest":"(?!NEXT_REDIRECT)[^"]+"/.test(html), role + " " + path);
        assert.ok(html.includes('<nav'), "Panel shell should render");
        if (path === "/wewin-agent") {
          for (const team of ["Học vụ (ACA)", "Marketing", "Sale (Office)"]) assert.ok(html.includes(team), team);
          assert.ok(html.includes("Claude") && html.includes("Gemini"), "Claude and Gemini tabs");
        }
      }
      // Invalid input proves API/SSO guards passed without calling an upstream service.
      for (const path of ["/api/placement?take=0", "/api/dailytalk-admin?section=invalid", "/api/cambridge-sso",
        "/api/sso/embed?product=invalid", "/api/sso/attempt?product=ielts", "/api/admin/academic?branch=invalid"]) {
        assert.equal((await request(path, session)).status, 400, role + " " + path);
      }
      assert.equal((await request("/api/admin/users", session, { method: "POST", body: "{}" })).status, 403);
      assert.equal((await request(permissions, session, { method: "PUT", body: "{}" })).status, 403);
      await socketAllowed("/api/zalo/realtime", session, true);
      await socketAllowed("/api/zalo-desk/realtime", session, true);
      await save(keys, 409, new Date(0).toISOString());
      console.log(`${role}: all-page grants, direct pages, read APIs, SSO validation and realtime passed; admin mutations denied.`);
    }
    await save(["tickets.bugs"], 400, undefined, ["tickets.features:create"]);
    await save(keys, 400, undefined, ["accounts:update"]);
    await save(keys, 400, undefined, ["logs:delete"]);
    await db.adminUser.update({ where: { id: account.id }, data: { role: "ADMIN" } });
    await save(keys, 200, undefined, []);
    await save(keys); // A legacy client must not clear action restrictions.
    const form = await request(permissions.replace("/api/admin/users", "/admin/accounts"), adminSession);
    assert.equal(form.status, 200);
    const html = await form.text();
    for (const label of ["Xem", "Tạo", "Sửa", "Xóa"]) assert.ok(html.includes(label + " · Tài khoản"), label);
    for (const [path, method] of [
      ["/api/admin/users", "POST"], ["/api/admin/users/test-user", "PATCH"],
      ["/api/admin/users/test-user", "DELETE"], [permissions, "PUT"],
      ["/api/tickets/bugs", "POST"], ["/api/tickets/bugs/test-item", "PATCH"],
      ["/api/tickets/features", "POST"], ["/api/tickets/features/test-item", "DELETE"],
      ["/api/workspace/staff", "DELETE"], ["/api/workspace/staff/me", "PATCH"],
      ["/api/workspace/my-tasks/test-item/complete", "POST"],
      ["/api/admin/hub/fastbots-chats", "POST"], ["/api/zalo-desk/contacts", "POST"],
      ["/api/zalo/conversations/test-item/reply", "POST"],
    ]) {
      assert.equal((await request(path, session, { method, body: "{}" })).status, 403, method + " " + path);
    }
    await save(keys, 200, undefined, ["accounts:create", "tickets.features:update"]);
    for (const [path, method, expected] of [
      ["/api/admin/users", "POST", 400], ["/api/admin/users/test-user", "PATCH", 403],
      ["/api/tickets/features/test-item", "PATCH", 400], ["/api/tickets/features", "POST", 403],
      ["/api/tickets/features/test-item", "DELETE", 403],
    ] as const) {
      assert.equal((await request(path, session, { method, body: "{}" })).status, expected, method + " " + path);
    }
    const selfUpdate = await request(`/api/admin/users/${admin.id}/permissions`, adminSession, { method: "PUT",
      body: JSON.stringify({ selected: keys, writes: [], updatedAt: admin.updatedAt.toISOString() }) });
    assert.equal(selfUpdate.status, 400, "Admin cannot remove their own accounts update permission");
    console.log("CRUD form, action validation, live read-only restrictions and independent write permissions passed.");
    await save([]);
    for (const path of ["/api/admin/users", "/api/admin/auth-events", "/api/my-classes", "/api/zalo/conversations",
      "/api/zalo-desk/accounts", "/api/admin/academic", "/api/admin/sale-pipeline", "/api/sso/embed?product=ielts"]) {
      assert.equal((await request(path, session)).status, 403, "revoked: " + path);
    }
    await socketAllowed("/api/zalo/realtime", session, false);
    await socketAllowed("/api/zalo-desk/realtime", session, false);
    const self = await request(`/api/admin/users/${admin.id}/permissions`, adminSession, { method: "PUT",
      body: JSON.stringify({ selected: keys.filter(key => key !== "accounts"), updatedAt: admin.updatedAt.toISOString() }) });
    assert.equal(self.status, 400, "Admin cannot remove their own accounts permission");
    console.log("Live revocation with an existing session, invalid grants, stale writes and self-lockout protection passed.");
  } finally {
    await db.adminUser.delete({ where: { id: account.id } });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
