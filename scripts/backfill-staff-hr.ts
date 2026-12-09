/**
 * One-off: ensure every AdminUser with role OFFICE/ACA exists in HrStaff.
 * Usage: npx tsx scripts/backfill-staff-hr.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

async function main() {
  const staff = await prisma.adminUser.findMany({
    where: { role: { in: ["OFFICE", "ACA"] } },
    select: { email: true, username: true, fullName: true },
  });

  let touched = 0;
  for (const row of staff) {
    const email = normalizeEmail(row.email);
    if (!email) continue;
    const fullName = (row.fullName?.trim() || row.username || email).slice(
      0,
      120,
    );
    const before = await prisma.hrStaff.findUnique({
      where: { email },
      select: { id: true, active: true, fullName: true },
    });
    if (!before) {
      await prisma.hrStaff.create({
        data: {
          email,
          fullName,
          position: "",
          hrTeams: [],
          active: true,
          syncedAt: new Date(),
        },
      });
      touched += 1;
      continue;
    }
    if (!before.active) {
      await prisma.hrStaff.update({
        where: { id: before.id },
        data: {
          active: true,
          syncedAt: new Date(),
          ...(before.fullName.trim() ? {} : { fullName }),
        },
      });
      touched += 1;
    }
  }

  console.log(
    `OFFICE/ACA accounts: ${staff.length}; created/reactivated: ${touched}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
