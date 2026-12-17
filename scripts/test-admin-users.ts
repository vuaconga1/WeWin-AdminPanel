import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";
import { compare } from "bcryptjs";

const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(process.cwd());

// Run against the local dev server and its database; never modifies existing users.
const base = "http://localhost:3000";
const prisma = new PrismaClient();
const username = `crud-test-${randomUUID().slice(0, 8)}`;
const email = `${username}@example.com`;
let createdId: string | undefined;

async function main() {
  const admin = await prisma.adminUser.findFirst({
    where: { role: "ADMIN" },
    select: { id: true, username: true, email: true, role: true },
  });
  assert.ok(admin, "Local database needs an admin");
  const secret = process.env.SESSION_SECRET || "wewin-dev-session-secret-change-me";
  function cookie() {
    const body = Buffer.from(JSON.stringify({ ...admin, exp: Date.now() + 600_000 })).toString("base64url");
    return `wewin_session=${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
  }
  const clientA = cookie();
  const clientB = cookie();
  async function request(path: string, method = "GET", body?: unknown, session = clientA) {
    const res = await fetch(`${base}/api/admin/users${path}`, {
      method,
      headers: { Cookie: session, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    assert.match(res.headers.get("cache-control") || "", /no-store/);
    return { status: res.status, body: await res.json() };
  }
  const input = { email, username, fullName: "CRUD test", role: "OFFICE", campus: "NTL", password: "TestPassword123!" };
  try {
    const created = await request("", "POST", input);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    createdId = created.body.user.id;
    assert.ok(createdId);
    assert.ok(await prisma.adminUser.findUnique({ where: { id: createdId }, select: { id: true } }));
    assert.equal((await prisma.hrStaff.findUniqueOrThrow({ where: { email }, select: { active: true } })).active, true);
    assert.equal((await request("", "POST", input)).status, 409);
    const list = await request(`?q=${username}`, "GET", undefined, clientB);
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].id, createdId);
    assert.ok(!("passwordHash" in list.body.items[0]));
    assert.equal((await request(`/${createdId}`, "PATCH", { fullName: "Updated CRUD test", campus: "XVNT" })).status, 200);
    const updated = await request(`?q=${username}`, "GET", undefined, clientB);
    assert.equal(updated.body.items[0].fullName, "Updated CRUD test");
    assert.equal(updated.body.items[0].campus, "XVNT");
    const newPassword = "ChangedPassword123!";
    assert.equal((await request(`/${createdId}`, "PATCH", { password: newPassword })).status, 200);
    const persisted = await prisma.adminUser.findUniqueOrThrow({ where: { id: createdId }, select: { passwordHash: true } });
    assert.ok(await compare(newPassword, persisted.passwordHash));
    assert.equal((await request(`/${createdId}`, "DELETE")).status, 200);
    assert.equal((await request(`?q=${username}`, "GET", undefined, clientB)).body.total, 0);
    assert.equal(await prisma.adminUser.findUnique({ where: { id: createdId }, select: { id: true } }), null);
    assert.equal((await prisma.hrStaff.findUniqueOrThrow({ where: { email }, select: { active: true } })).active, false);
    assert.equal((await request(`/${admin.id}`, "DELETE")).body.code, "CANNOT_DELETE_SELF");
    console.log("Account create/read/update/password/delete, duplicate checks, DB persistence and independent client reads passed.");
    for (const role of ["ADMIN", "OFFICE", "ACA", "MARKETING", "ACCOUNTANT", "LEADER", "TEACHER", "TA"] as const) {
      const roleUsername = `${username}-${role.toLowerCase()}`;
      const roleEmail = roleUsername + "@example.com";
      const nextEmail = roleUsername + "-changed@example.com";
      try {
        const result = await request("", "POST", { ...input, username: roleUsername, email: roleEmail, role });
        assert.equal(result.status, 201, JSON.stringify(result.body));
        const id = result.body.user.id;
        const staff = await prisma.hrStaff.findUniqueOrThrow({ where: { email: roleEmail }, select: { id: true, active: true } });
        assert.equal(staff.active, true);
        const board = await fetch(`${base}/api/workspace/board`, { headers: { Cookie: clientA }, signal: AbortSignal.timeout(30_000) });
        assert.equal(board.status, 200);
        assert.ok((await board.json()).people.some((person: { email: string }) => person.email === roleEmail));
        await prisma.hrStaff.update({ where: { id: staff.id }, data: { position: "HR curated", hrTeams: ["ACA"] } });
        assert.equal((await request(`/${id}`, "PATCH", { email: nextEmail })).status, 200);
        const changed = await prisma.hrStaff.findUniqueOrThrow({ where: { email: nextEmail }, select: { id: true, position: true, hrTeams: true } });
        assert.equal(changed.id, staff.id);
        assert.equal(changed.position, "HR curated");
        assert.deepEqual(changed.hrTeams, ["ACA"]);
        assert.equal((await request(`/${id}`, "DELETE")).status, 200);
        assert.equal((await prisma.hrStaff.findUniqueOrThrow({ where: { email: nextEmail }, select: { active: true } })).active, false);
      } finally {
        await prisma.adminUser.deleteMany({ where: { username: roleUsername } });
        await prisma.hrStaff.deleteMany({ where: { email: { in: [roleEmail, nextEmail] } } });
      }
    }
    console.log("All eight roles: automatic HR creation, Workspace visibility, email changes, curated field preservation and deactivation passed.");
  } finally {
    // Exact random test identity only, including cleanup after a failed assertion.
    await prisma.adminUser.deleteMany({ where: { email, username } });
    await prisma.hrStaff.deleteMany({ where: { email } });
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => prisma.$disconnect());
