/**
 * One-off: create OFFICE/ACA panel accounts from HR sheet filter.
 * Usage: npx tsx scripts/bulk-create-office-aca.ts [password]
 *
 * Default password: ADMIN_SEED_PASSWORD or WeWin@123
 */
import { hashSync } from "bcryptjs";
import { PrismaClient, type AdminRole } from "@prisma/client";

type SeedUser = {
  email: string;
  fullName: string;
  role: AdminRole;
  note?: string;
};

/** Filtered from sheet: vị trí contains office/academic + 2 special cases. */
const USERS: SeedUser[] = [
  {
    email: "backoffice@wewin.edu.vn",
    fullName: "HOÀNG SÁCH LÂM",
    role: "ACCOUNTANT",
    note: "Kế toán → Sale Pipeline only",
  },
  {
    email: "officemanager@wewin.edu.vn",
    fullName: "TRẦN NGỌC THANH TÂN",
    role: "LEADER",
    note: "Leader → full panel except /admin*",
  },
  {
    email: "hoangduong16042003@gmail.com",
    fullName: "NGUYỄN PHẠM HOÀNG DƯƠNG",
    role: "OFFICE",
    note: "OFFICE ADMIN",
  },
  {
    email: "dangthithanhnhan2004@gmail.com",
    fullName: "ĐẶNG THỊ THANH NHÀN",
    role: "OFFICE",
    note: "special case → OFFICE",
  },
  {
    email: "vanthanh200603@gmail.com",
    fullName: "NGUYỄN VĂN THÀNH",
    role: "OFFICE",
    note: "special case → OFFICE",
  },
  {
    email: "jenna.nguyen@wewin.edu.vn",
    fullName: "NGUYỄN THỊ KIỀU OANH",
    role: "ACA",
    note: "ACADEMIC COORDINATOR B2B",
  },
  {
    email: "thu.truong@wewin.edu.vn",
    fullName: "TRƯƠNG HOÀNG MINH THƯ",
    role: "LEADER",
    note: "Leader → full panel except /admin*",
  },
  {
    email: "minhhuyen0209@gmail.com",
    fullName: "PHẠM MINH HUYỀN",
    role: "ACA",
    note: "ACADEMIC COORDINATOR",
  },
  {
    email: "learnwlin@gmail.com",
    fullName: "NGUYỄN KHÁNH LINH",
    role: "ACA",
    note: "ACADEMIC COORDINATOR",
  },
];

function usernameFromEmail(email: string): string {
  const local = email.split("@")[0]?.trim().toLowerCase() ?? "";
  return local;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

const rawPassword =
  process.argv[2]?.trim() ||
  process.env.ADMIN_SEED_PASSWORD?.trim() ||
  "WeWin@123";

if (!rawPassword || rawPassword.length > 128) {
  console.error("Password is required (max 128 chars).");
  process.exit(1);
}

const password = rawPassword;
const prisma = new PrismaClient();

async function ensureHrStaff(input: {
  email: string;
  username: string;
  fullName: string;
}) {
  const email = normalizeEmail(input.email);
  const fullName = (input.fullName.trim() || input.username || email).slice(
    0,
    120,
  );
  const existing = await prisma.hrStaff.findUnique({
    where: { email },
    select: { id: true, fullName: true, active: true },
  });
  if (!existing) {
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
    return;
  }
  await prisma.hrStaff.update({
    where: { id: existing.id },
    data: {
      active: true,
      syncedAt: new Date(),
      ...(existing.fullName.trim() ? {} : { fullName }),
    },
  });
}

async function main() {
  console.log(`Creating ${USERS.length} accounts (password set for all).\n`);

  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (const seed of USERS) {
    const email = normalizeEmail(seed.email);
    const username = usernameFromEmail(email);
    const fullName = seed.fullName.trim().slice(0, 120);

    if (!username || !/^[a-zA-Z0-9._-]+$/.test(username) || username.length < 2) {
      console.error(`FAIL  ${email} — invalid username "${username}"`);
      failed += 1;
      continue;
    }

    const existing = await prisma.adminUser.findFirst({
      where: { OR: [{ email }, { username }] },
      select: { email: true, username: true, role: true },
    });
    if (existing) {
      console.log(
        `SKIP  ${email} — already exists as ${existing.username} (${existing.role})`,
      );
      skipped += 1;
      continue;
    }

    try {
      const row = await prisma.adminUser.create({
        data: {
          email,
          username,
          fullName,
          role: seed.role,
          passwordHash: hashSync(password, 12),
        },
        select: { email: true, username: true, role: true },
      });
      await ensureHrStaff({
        email: row.email,
        username: row.username,
        fullName,
      });
      console.log(
        `OK    ${row.username} <${row.email}> → ${row.role}${seed.note ? ` (${seed.note})` : ""}`,
      );
      created += 1;
    } catch (err) {
      console.error(`FAIL  ${email}`, err);
      failed += 1;
    }
  }

  console.log(
    `\nDone. created=${created} skipped=${skipped} failed=${failed}`,
  );
  console.log(`Shared initial password: ${password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
