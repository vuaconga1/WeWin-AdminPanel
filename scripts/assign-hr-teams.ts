/**
 * Assign Workspace HR teams from the roster provided by ops.
 * Usage: npx tsx scripts/assign-hr-teams.ts
 *
 * Team keys must match HR_TEAM_OPTIONS in src/lib/workspace/constants.ts.
 */
import { PrismaClient } from "@prisma/client";
import {
  HR_TEAM_OPTIONS,
  normalizeHrTeams,
  type HrTeamOption,
} from "../src/lib/workspace/constants";

/** Authoritative membership for these four teams (replaces prior tags on them). */
const ROSTER: { email: string; teams: HrTeamOption[] }[] = [
  // sale XVNT
  { email: "vanthanh200603@gmail.com", teams: ["sale XVNT"] },
  { email: "thu.truong@wewin.edu.vn", teams: ["sale XVNT"] },
  { email: "xvnt@wewin.edu.vn", teams: ["sale XVNT"] },
  // sale NTL (+ Oanh also ACA)
  { email: "jenna.nguyen@wewin.edu.vn", teams: ["sale NTL", "ACA"] },
  { email: "officemanager@wewin.edu.vn", teams: ["sale NTL"] },
  { email: "nt@wewin.edu.vn", teams: ["sale NTL"] },
  { email: "dangthithanhnhan2004@gmail.com", teams: ["sale NTL"] },
  { email: "phamdoankimnganmc@gmail.com", teams: ["sale NTL"] },
  // Kế toán
  { email: "backoffice@wewin.edu.vn", teams: ["Kế toán"] },
  // ACA
  { email: "learnwlin@gmail.com", teams: ["ACA"] },
  { email: "minhhuyen0209@gmail.com", teams: ["ACA"] },
];

const MANAGED_TEAMS = new Set<HrTeamOption>([
  "sale NTL",
  "sale XVNT",
  "Kế toán",
  "ACA",
]);

const prisma = new PrismaClient();

async function main() {
  const byEmail = new Map(
    ROSTER.map((r) => [r.email.trim().toLowerCase(), normalizeHrTeams(r.teams)]),
  );

  const all = await prisma.adminUser.findMany({
    select: { id: true, email: true, fullName: true, username: true, hrTeams: true },
    orderBy: { email: "asc" },
  });

  for (const row of all) {
    const email = row.email.trim().toLowerCase();
    const label = row.fullName?.trim() || row.username;
    const current = normalizeHrTeams(row.hrTeams);
    const kept = current.filter((t) => !MANAGED_TEAMS.has(t));
    const assigned = byEmail.get(email) ?? [];
    const next = normalizeHrTeams([...kept, ...assigned]);

    const same =
      next.length === current.length &&
      next.every((t, i) => t === current[i]);
    if (same) {
      console.log(`SKIP  ${label} <${email}> [${current.join(", ") || "—"}]`);
      continue;
    }

    await prisma.adminUser.update({
      where: { id: row.id },
      data: { hrTeams: next },
    });
    console.log(
      `OK    ${label} <${email}>\n      ${current.join(", ") || "—"} → ${next.join(", ") || "—"}`,
    );
  }

  for (const email of byEmail.keys()) {
    const found = all.some((r) => r.email.trim().toLowerCase() === email);
    if (!found) console.log(`MISS  ${email} — not in AdminUser`);
  }

  console.log("\nAllowed teams:", HR_TEAM_OPTIONS.join(" | "));
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
