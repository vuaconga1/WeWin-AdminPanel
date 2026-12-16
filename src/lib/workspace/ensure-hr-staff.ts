import "server-only";
import { prisma } from "@/lib/db";
import { normalizeEmail } from "@/lib/workspace/constants";

type PanelPerson = {
  email: string;
  username: string;
  fullName?: string | null;
};

function displayName(person: PanelPerson, email: string): string {
  const name = person.fullName?.trim() || person.username.trim() || email;
  return name.slice(0, 120) || email;
}

/**
 * Ensure a panel OFFICE/ACA account appears in the Workspace HR directory.
 * Does not overwrite position / hrTeams (HR fills those later).
 */
export async function ensureActiveHrStaff(
  person: PanelPerson,
): Promise<void> {
  const email = normalizeEmail(person.email || "");
  if (!email) return;

  const existing = await prisma.hrStaff.findUnique({
    where: { email },
    select: { id: true, fullName: true },
  });

  if (!existing) {
    await prisma.hrStaff.create({
      data: {
        email,
        fullName: displayName(person, email),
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
      // Only fill blank names; keep HR-edited names intact.
      ...(existing.fullName.trim()
        ? {}
        : { fullName: displayName(person, email) }),
    },
  });
}

/**
 * Keep HrStaff in sync when an OFFICE/ACA panel account email changes.
 */
export async function syncHrStaffEmailChange(opts: {
  previousEmail: string;
  nextEmail: string;
  username: string;
  fullName?: string | null;
}): Promise<void> {
  const previousEmail = normalizeEmail(opts.previousEmail);
  const nextEmail = normalizeEmail(opts.nextEmail);
  if (!nextEmail) return;

  if (!previousEmail || previousEmail === nextEmail) {
    await ensureActiveHrStaff({
      email: nextEmail,
      username: opts.username,
      fullName: opts.fullName,
    });
    return;
  }

  const [previous, next] = await Promise.all([
    prisma.hrStaff.findUnique({
      where: { email: previousEmail },
      select: { id: true, position: true, hrTeams: true, fullName: true },
    }),
    prisma.hrStaff.findUnique({
      where: { email: nextEmail },
      select: { id: true },
    }),
  ]);

  if (previous && !next) {
    await prisma.hrStaff.update({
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
  });

  if (previous && next && previous.id !== next.id) {
    await prisma.hrStaff.update({
      where: { id: previous.id },
      data: { active: false, syncedAt: new Date() },
    });
  }
}

/** Deactivate directory row when a panel account is removed. */
export async function deactivateHrStaffByEmail(email: string): Promise<void> {
  const key = normalizeEmail(email || "");
  if (!key) return;
  await prisma.hrStaff.updateMany({
    where: { email: key, active: true },
    data: { active: false, syncedAt: new Date() },
  });
}

/** Backfill all non-admin panel operator rows into HrStaff (idempotent). */
export async function backfillStaffIntoHrDirectory(): Promise<number> {
  const staff = await prisma.adminUser.findMany({
    where: { role: { in: ["OFFICE", "ACA", "MARKETING", "ACCOUNTANT", "LEADER"] } },
    select: { email: true, username: true, fullName: true },
  });

  let createdOrReactivated = 0;
  for (const row of staff) {
    const email = normalizeEmail(row.email);
    if (!email) continue;
    const before = await prisma.hrStaff.findUnique({
      where: { email },
      select: { id: true, active: true },
    });
    await ensureActiveHrStaff(row);
    if (!before || !before.active) createdOrReactivated += 1;
  }
  return createdOrReactivated;
}
