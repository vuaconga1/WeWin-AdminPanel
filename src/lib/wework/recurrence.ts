import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { addCadence, isoDateOnly, parseIsoDate, periodKey } from "@/lib/wework/constants";

function shiftDate(value: Date | null, cadence: "week" | "month" | "quarter" | "year") {
  if (!value) return null;
  return addCadence(value, cadence);
}

/** Create the next occurrence for due recurrences. Idempotent per period key. */
export async function runWeworkRecurrence() {
  const due = await prisma.weworkRecurrence.findMany({
    where: { active: true, nextRunAt: { lte: new Date() } },
    orderBy: { nextRunAt: "asc" },
    take: 20,
    select: {
      id: true,
      cadence: true,
      nextRunAt: true,
      lastPeriod: true,
      task: {
        select: {
          id: true,
          spaceId: true,
          listId: true,
          name: true,
          description: true,
          assignerEmail: true,
          assigneeEmail: true,
          startDate: true,
          dueDate: true,
          dueTime: true,
          important: true,
          urgent: true,
          createdById: true,
        },
      },
    },
  });
  let created = 0;
  for (const row of due) {
    const key = periodKey(row.nextRunAt, row.cadence);
    if (row.lastPeriod === key) {
      await prisma.weworkRecurrence.update({
        where: { id: row.id },
        data: { nextRunAt: addCadence(row.nextRunAt, row.cadence) },
      });
      continue;
    }
    const start = shiftDate(row.task.startDate, row.cadence);
    const dueDate = shiftDate(row.task.dueDate, row.cadence);
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.weworkRecurrence.updateMany({
        where: { id: row.id, lastPeriod: row.lastPeriod, active: true },
        data: {
          lastPeriod: key,
          lastRunAt: new Date(),
          nextRunAt: addCadence(row.nextRunAt, row.cadence),
        },
      });
      if (!claimed.count) return;
      await tx.weworkTask.create({
        data: {
          spaceId: row.task.spaceId,
          listId: row.task.listId,
          name: row.task.name,
          description: row.task.description,
          createdById: row.task.createdById,
          assignerEmail: row.task.assignerEmail,
          assigneeEmail: row.task.assigneeEmail,
          startDate: start,
          dueDate: dueDate,
          dueTime: row.task.dueTime,
          important: row.task.important,
          urgent: row.task.urgent,
          versionToken: randomUUID(),
        },
      });
      created += 1;
    });
  }
  return { created, scanned: due.length };
}

export function nextDateHint(iso: string, cadence: "week" | "month" | "quarter" | "year") {
  if (!iso) return "";
  return isoDateOnly(addCadence(parseIsoDate(iso), cadence));
}
