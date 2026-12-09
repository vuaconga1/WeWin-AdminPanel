/**
 * Sync HrStaff.position from HR sheet titles for existing panel accounts,
 * and upsert Phạm Đoàn Kim Ngân.
 *
 * Usage: npx tsx scripts/sync-hr-positions.ts
 */
import { PrismaClient } from "@prisma/client";
import {
  HR_POSITION_OPTIONS,
  normalizeEmail,
  normalizeHrPosition,
} from "../src/lib/workspace/constants";

const prisma = new PrismaClient();

/** Positions taken from Bảng thông tin nhân viên + bulk-create notes. */
const POSITION_BY_EMAIL: Record<string, string> = {
  "backoffice@wewin.edu.vn": "OFFICE MANAGER",
  "officemanager@wewin.edu.vn": "OFFICE MANAGER",
  "hoangduong16042003@gmail.com": "OFFICE ADMIN",
  "jenna.nguyen@wewin.edu.vn": "ACADEMIC COORDINATOR B2B",
  "thu.truong@wewin.edu.vn": "ACADEMIC MANAGER",
  "minhhuyen0209@gmail.com": "ACADEMIC COORDINATOR",
  "learnwlin@gmail.com": "ACADEMIC COORDINATOR",
  "dangthithanhnhan2004@gmail.com": "EDUCATION CONSULTANT",
  "vanthanh200603@gmail.com": "EDUCATION CONSULTANT",
  "phamdoankimnganmc@gmail.com": "Sales",
};

const KIM_NGAN = {
  email: "phamdoankimnganmc@gmail.com",
  fullName: "PHẠM ĐOÀN KIM NGÂN",
  position: "Sales",
  hrTeams: ["sale NTL"] as string[],
};

async function main() {
  const allowed = new Set<string>(HR_POSITION_OPTIONS);
  for (const [email, position] of Object.entries(POSITION_BY_EMAIL)) {
    if (!allowed.has(position)) {
      throw new Error(`Unknown position for ${email}: ${position}`);
    }
  }

  const staff = await prisma.hrStaff.findMany({
    select: { id: true, email: true, fullName: true, position: true },
  });

  let updated = 0;
  for (const row of staff) {
    const email = normalizeEmail(row.email);
    const next = POSITION_BY_EMAIL[email];
    if (!next) continue;
    const position = normalizeHrPosition(next);
    if (!position || position === row.position) continue;
    await prisma.hrStaff.update({
      where: { id: row.id },
      data: { position, syncedAt: new Date() },
    });
    updated += 1;
    console.log(`updated ${email} → ${position}`);
  }

  const kimEmail = normalizeEmail(KIM_NGAN.email);
  const existingKim = await prisma.hrStaff.findUnique({
    where: { email: kimEmail },
    select: { id: true },
  });

  if (existingKim) {
    await prisma.hrStaff.update({
      where: { id: existingKim.id },
      data: {
        fullName: KIM_NGAN.fullName,
        position: KIM_NGAN.position,
        hrTeams: KIM_NGAN.hrTeams,
        active: true,
        syncedAt: new Date(),
      },
    });
    console.log(`updated ${kimEmail} (Phạm Đoàn Kim Ngân)`);
  } else {
    await prisma.hrStaff.create({
      data: {
        email: kimEmail,
        fullName: KIM_NGAN.fullName,
        position: KIM_NGAN.position,
        hrTeams: KIM_NGAN.hrTeams,
        active: true,
        syncedAt: new Date(),
      },
    });
    console.log(`created ${kimEmail} (Phạm Đoàn Kim Ngân)`);
  }

  // Also refresh AdminUser fullName when we have a sheet name.
  const nameByEmail: Record<string, string> = {
    ...Object.fromEntries(
      staff
        .filter((s) => POSITION_BY_EMAIL[normalizeEmail(s.email)])
        .map((s) => [normalizeEmail(s.email), s.fullName]),
    ),
    [kimEmail]: KIM_NGAN.fullName,
  };
  // Prefer canonical names from known accounts in AdminUser already.
  void nameByEmail;

  console.log(`Done. Positions updated: ${updated}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
