import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const [users, staff] = await Promise.all([
    prisma.adminUser.findMany({
      select: { email: true, fullName: true, username: true, role: true },
      orderBy: { email: "asc" },
    }),
    prisma.hrStaff.findMany({
      select: {
        email: true,
        fullName: true,
        position: true,
        hrTeams: true,
        active: true,
      },
      orderBy: { email: "asc" },
    }),
  ]);
  console.log("ADMIN_USERS", JSON.stringify(users, null, 2));
  console.log("HR_STAFF", JSON.stringify(staff, null, 2));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
