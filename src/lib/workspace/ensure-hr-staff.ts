import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizeEmail } from "@/lib/workspace/constants";

type PanelPerson = {
  email: string;
  username: string;
  fullName?: string | null;
};
type HrDb = Pick<Prisma.TransactionClient, "hrStaff">;

function displayName(person: PanelPerson, email: string): string {
  const name = person.fullName?.trim() || person.username.trim() || email;
  return name.slice(0, 120) || email;
}

/**
 * Ensure every panel account appears in the Workspace HR directory.
 * Does not overwrite position / hrTeams (HR fills those later).
 */
export async function ensureActiveHrStaff(
  person: PanelPerson,
  db: HrDb = prisma,
): Promise<void> {
  const email = normalizeEmail(person.email || "");
  if (!email) return;

  await db.hrStaff.upsert({
    where: { email },
    create: {
      email,
      fullName: displayName(person, email),
      position: "",
      hrTeams: [],
      active: true,
      syncedAt: new Date(),
    },
    update: {
      active: true,
      syncedAt: new Date(),
    },
    select: { id: true },
  });
  // Conditional update preserves HR edits, including concurrent changes.
  await db.hrStaff.updateMany({
    where: { email, fullName: "" },
    data: { fullName: displayName(person, email) },
  });
}

/**
 * Keep HrStaff in sync when a panel account email changes.
 */
export async function syncHrStaffEmailChange(opts: {
  previousEmail: string;
  nextEmail: string;
  username: string;
  fullName?: string | null;
}, db: HrDb = prisma): Promise<void> {
  const previousEmail = normalizeEmail(opts.previousEmail);
  const nextEmail = normalizeEmail(opts.nextEmail);
  if (!nextEmail) return;

  if (!previousEmail || previousEmail === nextEmail) {
    await ensureActiveHrStaff({
      email: nextEmail,
      username: opts.username,
      fullName: opts.fullName,
    }, db);
    return;
  }

  const [previous, next] = await Promise.all([
    db.hrStaff.findUnique({
      where: { email: previousEmail },
      select: { id: true, position: true, hrTeams: true, fullName: true },
    }),
    db.hrStaff.findUnique({
      where: { email: nextEmail },
      select: { id: true },
    }),
  ]);

  if (previous && !next) {
    await db.hrStaff.update({
      where: { id: previous.id },
      data: {
        email: nextEmail,
        active: true,
        syncedAt: new Date(),
        fullName:
          opts.fullName?.trim() ||
          previous.fullName ||
          displayName(
            { email: nextEmail, username: opts.username, fullName: opts.fullName },
            nextEmail,
          ),
      },
    });
    return;
  }

  await ensureActiveHrStaff({
    email: nextEmail,
    username: opts.username,
    fullName: opts.fullName,
  }, db);

  if (previous && next && previous.id !== next.id) {
    await db.hrStaff.update({
      where: { id: previous.id },
      data: { active: false, syncedAt: new Date() },
    });
  }
}

/** Deactivate directory row when a panel account is removed. */
export async function deactivateHrStaffByEmail(email: string, db: HrDb = prisma): Promise<void> {
  const key = normalizeEmail(email || "");
  if (!key) return;
  await db.hrStaff.updateMany({
    where: { email: key, active: true },
    data: { active: false, syncedAt: new Date() },
  });
}

/** Backfill every account in bounded batches without overwriting HR-maintained fields. */
export async function backfillStaffIntoHrDirectory(): Promise<number> {
  let cursor: string | undefined;
  let touched = 0;
  for (;;) {
    const accounts = await prisma.adminUser.findMany({
      select: { id: true, email: true, username: true, fullName: true },
      orderBy: { id: "asc" }, take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!accounts.length) break;
    const now = new Date();
    const people = accounts.filter(row => normalizeEmail(row.email)).map(row => ({
      email: normalizeEmail(row.email), fullName: displayName(row, normalizeEmail(row.email)),
      position: "", hrTeams: [], active: true, syncedAt: now,
    }));
    const [created, reactivated] = await prisma.$transaction([
      prisma.hrStaff.createMany({ data: people, skipDuplicates: true }),
      prisma.hrStaff.updateMany({
        where: { email: { in: people.map(person => person.email) }, active: false },
        data: { active: true, syncedAt: now },
      }),
    ]);
    touched += created.count + reactivated.count;
    cursor = accounts[accounts.length - 1].id;
  }
  return touched;
}
