// Read-only preview by default. --apply mirrors production accounts into LOCAL Docker Postgres.
// A full local database dump is required before any local write. Production is never modified.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, openSync, closeSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(process.cwd(), true);
for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(process.env[key]).hostname)) {
    throw new Error("Account import is restricted to local PostgreSQL");
  }
}
const apply = process.argv.includes("--apply");
const select = {
  id: true, email: true, username: true, passwordHash: true, fullName: true,
  role: true, campus: true, hiddenPages: true, grantedPages: true,
  avatarData: true, avatarMimeType: true, avatarUpdatedAt: true, createdAt: true, updatedAt: true,
};
const exportScript = `
  require('@next/env').loadEnvConfig(process.cwd());
  const {PrismaClient}=require('@prisma/client');
  const db=new PrismaClient();
  (async()=>{
    const rows=await db.adminUser.findMany({select:${JSON.stringify(select)},orderBy:{email:'asc'}});
    process.stdout.write(JSON.stringify(rows.map(row=>({...row,avatarData:row.avatarData?Buffer.from(row.avatarData).toString('base64'):null}))));
  })().catch(()=>{process.stderr.write('Account export failed');process.exitCode=1;}).finally(()=>db.$disconnect());
`;
const source = JSON.parse(execFileSync("ssh", [
  "-i", path.join(homedir(), ".ssh", "wewin_vps_ed25519"), "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
  "root@27.0.15.229", "cd /var/www/wewin-admin && node",
], { input: exportScript, encoding: "utf8", maxBuffer: 30 * 1024 * 1024, timeout: 60_000 }));
if (!source.length || !source.some(row => row.role === "ADMIN" && !row.hiddenPages.includes("accounts"))) {
  throw new Error("Source must contain an admin with accounts access");
}
const db = new PrismaClient({ log: [] });
try {
  const local = await db.adminUser.findMany({ select });
  const byId = new Map(local.map(row => [row.id, row]));
  const byEmail = new Map(local.map(row => [row.email.toLowerCase(), row]));
  const byUsername = new Map(local.map(row => [row.username, row]));
  const used = new Set();
  const plan = source.map(row => {
    const candidates = new Set([byId.get(row.id), byEmail.get(row.email.toLowerCase()), byUsername.get(row.username)].filter(Boolean));
    if (candidates.size > 1) throw new Error("Conflicting local account identities; import stopped before writes");
    const existing = [...candidates][0];
    const id = existing?.id || row.id;
    if (used.has(id)) throw new Error("Two source accounts map to one local identity");
    used.add(id);
    return { row, id, existing: !!existing };
  });
  const localOnly = local.filter(row => !used.has(row.id));
  console.log(JSON.stringify({ productionAccounts: source.length, localAccounts: local.length,
    create: plan.filter(item => !item.existing).length, update: plan.filter(item => item.existing).length,
    localOnlyToArchiveAndRemove: localOnly.length, apply }));
  if (apply) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupDir = path.resolve(".local-backups", "accounts-" + stamp);
    mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const dumpPath = path.join(backupDir, "local-before.dump");
    const target = new URL(process.env.DATABASE_URL);
    const fd = openSync(dumpPath, "wx", 0o600);
    try {
      execFileSync("docker", ["exec", "wewin-admin-postgres", "pg_dump", "-Fc", "-U",
        decodeURIComponent(target.username), "-d", target.pathname.slice(1)],
      { stdio: ["ignore", fd, "pipe"], timeout: 120_000 });
    } finally { closeSync(fd); }
    writeFileSync(path.join(backupDir, "production-accounts.json"), JSON.stringify(source), { flag: "wx", mode: 0o600 });
    await db.$transaction(async tx => {
      // Preserve existing local IDs and their relations; archive local-only accounts in the full dump.
      for (const { row, id } of plan) {
        const { id: _sourceId, ...fields } = row;
        const data = { ...fields, avatarData: fields.avatarData ? Buffer.from(fields.avatarData, "base64") : null };
        await tx.adminUser.upsert({ where: { id }, create: { id, ...data }, update: data, select: { id: true } });
      }
      await tx.adminUser.deleteMany({ where: { id: { in: localOnly.map(row => row.id) } } });
      const people = source.map(row => ({ email: row.email.toLowerCase(),
        fullName: (row.fullName?.trim() || row.username || row.email).slice(0, 120),
        position: "", hrTeams: [], active: true, syncedAt: new Date() }));
      await tx.hrStaff.createMany({ data: people, skipDuplicates: true });
      await tx.hrStaff.updateMany({ where: { email: { in: people.map(row => row.email) }, active: false }, data: { active: true } });
      const sourceEmails = new Set(people.map(row => row.email));
      await tx.hrStaff.updateMany({ where: { email: { in: localOnly.map(row => row.email).filter(email => !sourceEmails.has(email.toLowerCase())) } }, data: { active: false } });
    }, { timeout: 30_000, isolationLevel: "Serializable" });
    const actual = await db.adminUser.findMany({ select, orderBy: { email: "asc" } });
    const fingerprint = rows => createHash("sha256").update(JSON.stringify(rows.map(({ id: _id, ...row }) => ({
      ...row, avatarData: row.avatarData ? (typeof row.avatarData === "string" ? row.avatarData : Buffer.from(row.avatarData).toString("base64")) : null,
    })))).digest("hex");
    if (fingerprint(actual) !== fingerprint(source)) throw new Error("Account verification failed; use the local backup to inspect");
    console.log(JSON.stringify({ synchronizedAccounts: actual.length, verified: true, backupDir }));
  }
} finally { await db.$disconnect(); }
