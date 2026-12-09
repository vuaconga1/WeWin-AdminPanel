/**
 * Assign ACCOUNTANT / LEADER roles to named panel accounts.
 * Usage: npx tsx scripts/assign-accountant-leader-roles.ts
 */
import { PrismaClient, type AdminRole } from "@prisma/client";

const ASSIGNMENTS: { email: string; role: AdminRole; fullName: string }[] = [
  {
    email: "backoffice@wewin.edu.vn",
    role: "ACCOUNTANT",
    fullName: "HOÀNG SÁCH LÂM",
  },
  {
    email: "officemanager@wewin.edu.vn",
    role: "LEADER",
    fullName: "TRẦN NGỌC THANH TÂN",
  },
  {
    email: "thu.truong@wewin.edu.vn",
    role: "LEADER",
    fullName: "TRƯƠNG HOÀNG MINH THƯ",
  },
];

const prisma = new PrismaClient();

async function main() {
  for (const row of ASSIGNMENTS) {
    const email = row.email.toLowerCase();
    const existing = await prisma.adminUser.findUnique({
      where: { email },
      select: { id: true, email: true, username: true, role: true, fullName: true },
    });
    if (!existing) {
      console.log(`MISS  ${email} — account not found (create via /admin/accounts first)`);
      continue;
    }
    const updated = await prisma.adminUser.update({
      where: { email },
      data: {
        role: row.role,
        fullName: existing.fullName?.trim() ? existing.fullName : row.fullName,
      },
      select: { email: true, username: true, role: true, fullName: true },
    });
    console.log(
      `OK    ${updated.fullName || updated.username} <${updated.email}> ${existing.role} → ${updated.role}`,
    );
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
