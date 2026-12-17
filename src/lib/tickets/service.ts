import "server-only";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { after } from "next/server";
import type { z } from "zod";
import { notifyTicketTabs } from "@/lib/sidebar-notices-realtime";
import { prisma } from "@/lib/db";
import { sniffImageMime } from "@/lib/image-mime";
import type { SessionUser } from "@/lib/session";
import {
  BUG_PAGE_SIZE,
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  PHOTO_MIME_TYPES,
  TICKET_STATUSES,
  type TicketStatusValue,
} from "@/lib/tickets/constants";
import {
  notifyNewTicket,
  notifyTicketReview,
  notifyUrgentTicket,
} from "@/lib/tickets/notify";
import type {
  bugCreateSchema,
  bugUpdateSchema,
  featureSchema,
  ticketListQuerySchema,
} from "@/lib/tickets/schemas";

export class TicketError extends Error {
  code: string;
  fields?: Record<string, string>;
  constructor(code: string, message?: string, fields?: Record<string, string>) {
    super(message ?? code);
    this.code = code;
    this.fields = fields;
  }
}

export type TicketListQuery = z.infer<typeof ticketListQuerySchema>;

const VN_OFFSET = "+07:00";

/** Month "YYYY-MM" (Asia/Bangkok) -> [start, end) UTC instants. */
function monthRange(month: string): { gte: Date; lt: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return {
    gte: new Date(`${month}-01T00:00:00${VN_OFFSET}`),
    lt: new Date(`${next}-01T00:00:00${VN_OFFSET}`),
  };
}

function vnDateKey(date = new Date()): string {
  return new Date(date.getTime() + 7 * 3600 * 1000)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "");
}

/** Calendar day (1–31) in Asia/Ho_Chi_Minh. */
export function vnDayOfMonth(date = new Date()): number {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "numeric",
  }).format(date);
  return Number(day);
}

/** Start of the current calendar month in Asia/Ho_Chi_Minh (as UTC Date). */
export function vnMonthStart(date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  if (!year || !month) throw new Error("VN_MONTH_PARSE_FAILED");
  return new Date(`${year}-${month}-01T00:00:00${VN_OFFSET}`);
}

/**
 * Monthly cleanup: delete previous-month screenshots from Google Drive and DB.
 * Ticket rows stay; `hasPhoto` is cleared when no attachments remain.
 */
export async function purgeTicketPhotosBefore(before = vnMonthStart()) {
  const { deleteTicketPhotosCreatedBefore, isTicketDriveConfigured } =
    await import("@/lib/tickets/drive");

  let driveDeleted = 0;
  let driveScanned = 0;
  if (isTicketDriveConfigured()) {
    const drive = await deleteTicketPhotosCreatedBefore(before);
    driveDeleted = drive.deletedIds.length;
    driveScanned = drive.scanned;
  }

  const stale = await prisma.bugTicketAttachment.findMany({
    where: { createdAt: { lt: before } },
    select: { id: true, ticketId: true },
  });

  if (!stale.length) {
    return {
      deleted: 0,
      driveDeleted,
      driveScanned,
      ticketsTouched: 0,
      before: before.toISOString(),
    };
  }

  const ticketIds = [...new Set(stale.map((row) => row.ticketId))];
  const deleted = await prisma.bugTicketAttachment.deleteMany({
    where: { id: { in: stale.map((row) => row.id) } },
  });

  const stillHave = await prisma.bugTicketAttachment.findMany({
    where: { ticketId: { in: ticketIds } },
    select: { ticketId: true },
    distinct: ["ticketId"],
  });
  const stillHaveSet = new Set(stillHave.map((row) => row.ticketId));
  const clearIds = ticketIds.filter((id) => !stillHaveSet.has(id));
  if (clearIds.length) {
    await prisma.bugTicket.updateMany({
      where: { id: { in: clearIds } },
      data: { hasPhoto: false },
    });
  }

  return {
    deleted: deleted.count,
    driveDeleted,
    driveScanned,
    ticketsTouched: ticketIds.length,
    before: before.toISOString(),
  };
}

function displayName(user: SessionUser): string {
  return (user.fullName || user.username).slice(0, 120);
}

// ---------------------------------------------------------------------------
// Bug tickets
// ---------------------------------------------------------------------------

const bugListSelect = {
  id: true,
  code: true,
  title: true,
  system: true,
  team: true,
  branch: true,
  reporterName: true,
  priority: true,
  status: true,
  owner: true,
  hasPhoto: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BugTicketSelect;

function bugWhere(q: TicketListQuery, withStatus = true): Prisma.BugTicketWhereInput {
  const where: Prisma.BugTicketWhereInput = {};
  if (q.month) where.createdAt = monthRange(q.month);
  if (q.team) where.team = q.team;
  if (withStatus && q.status) where.status = q.status;
  if (q.q) {
    const contains = { contains: q.q, mode: "insensitive" as const };
    where.OR = [
      { code: contains },
      { title: contains },
      { system: contains },
      { reporterName: contains },
      { owner: contains },
    ];
  }
  return where;
}

function serializeBugRow(row: {
  id: string;
  code: string;
  title: string;
  system: string;
  team: string;
  branch: string;
  reporterName: string;
  priority: string;
  status: string;
  owner: string | null;
  hasPhoto: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listBugs(q: TicketListQuery) {
  const where = bugWhere(q);
  // Status counters ignore the status filter itself (cards act as filters).
  const countsWhere = bugWhere(q, false);
  const skip = (q.page - 1) * BUG_PAGE_SIZE;

  // Derive `total` from the status groupBy instead of running a redundant count().
  const [rows, grouped] = await Promise.all([
    prisma.bugTicket.findMany({
      where,
      select: bugListSelect,
      orderBy: { createdAt: "desc" },
      skip,
      take: BUG_PAGE_SIZE,
    }),
    prisma.bugTicket.groupBy({
      by: ["status"],
      where: countsWhere,
      _count: { _all: true },
    }),
  ]);

  const counts = Object.fromEntries(
    TICKET_STATUSES.map((s) => [s, 0]),
  ) as Record<TicketStatusValue, number>;
  let all = 0;
  for (const g of grouped) {
    counts[g.status] = g._count._all;
    all += g._count._all;
  }
  const total = q.status ? counts[q.status] : all;

  return {
    items: rows.map(serializeBugRow),
    total,
    page: q.page,
    pageSize: BUG_PAGE_SIZE,
    counts: { all, ...counts },
  };
}

export async function getBugDetail(id: string) {
  const row = await prisma.bugTicket.findUnique({
    where: { id },
    select: {
      ...bugListSelect,
      description: true,
      resolution: true,
      // Ids only — blobs are served per-photo by the attachment route.
      attachments: {
        orderBy: { position: "asc" },
        select: { id: true },
      },
      history: {
        orderBy: { createdAt: "asc" },
        take: 100,
        select: {
          id: true,
          status: true,
          owner: true,
          note: true,
          actorName: true,
          createdAt: true,
        },
      },
    },
  });
  if (!row) throw new TicketError("NOT_FOUND");
  const { attachments, ...rest } = row;
  return {
    ...serializeBugRow(rest),
    description: rest.description,
    resolution: rest.resolution,
    photos: attachments.map((a) => ({ id: a.id })),
    history: row.history.map((h) => ({
      ...h,
      createdAt: h.createdAt.toISOString(),
    })),
  };
}

/** Validate an uploaded screenshot by size and magic bytes (never trust file.type). */
export async function readPhoto(
  file: File,
): Promise<{ mimeType: string; data: Buffer }> {
  if (file.size > MAX_PHOTO_BYTES) throw new TicketError("PHOTO_TOO_LARGE");
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length > MAX_PHOTO_BYTES) throw new TicketError("PHOTO_TOO_LARGE");
  const mimeType = sniffImageMime(data);
  if (!mimeType || !(PHOTO_MIME_TYPES as readonly string[]).includes(mimeType)) {
    throw new TicketError("PHOTO_TYPE_INVALID");
  }
  return { mimeType, data };
}

/** Validate a batch of uploads: 0..MAX_PHOTOS files, each checked as above. */
export async function readPhotos(
  files: File[],
): Promise<{ mimeType: string; data: Buffer }[]> {
  if (files.length > MAX_PHOTOS) throw new TicketError("PHOTOS_TOO_MANY");
  return Promise.all(files.map((f) => readPhoto(f)));
}

function newBugCode(): string {
  const rand = randomBytes(4).toString("hex").slice(0, 5).toUpperCase();
  return `BUG-${vnDateKey()}-${rand}`;
}

export async function createBug(
  user: SessionUser,
  input: z.infer<typeof bugCreateSchema>,
  photos: { mimeType: string; data: Buffer }[],
) {
  const actorName = displayName(user);
  const {
    deleteTicketPhoto,
    isDriveStorageQuotaError,
    isTicketDriveConfigured,
    uploadTicketPhoto,
  } = await import("@/lib/tickets/drive");
  let useDrive = isTicketDriveConfigured();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newBugCode();
    const driveFileIds: string[] = [];
    try {
      let attachmentRows: {
        mimeType: string;
        data: Buffer;
        position: number;
        driveFileId?: string;
      }[] = [];

      if (photos.length) {
        if (useDrive) {
          try {
            for (let position = 0; position < photos.length; position += 1) {
              const photo = photos[position]!;
              const uploaded = await uploadTicketPhoto({
                ticketCode: code,
                position,
                mimeType: photo.mimeType,
                data: photo.data,
              });
              driveFileIds.push(uploaded.fileId);
              attachmentRows.push({
                mimeType: photo.mimeType,
                data: Buffer.alloc(0),
                position,
                driveFileId: uploaded.fileId,
              });
            }
          } catch (driveErr) {
            // Personal My Drive + service account has no storage quota.
            // Roll back partial uploads and keep the ticket by storing in DB.
            if (driveFileIds.length) {
              await Promise.all(
                driveFileIds.map((fileId) =>
                  deleteTicketPhoto(fileId).catch(() => undefined),
                ),
              );
              driveFileIds.length = 0;
            }
            if (isDriveStorageQuotaError(driveErr)) {
              console.warn(
                "[tickets] Drive rejected service-account upload (no storage quota on My Drive). " +
                  "Use a Shared Drive, or set GOOGLE_DRIVE_IMPERSONATE_USER / OAuth refresh token. " +
                  "Falling back to DB for this ticket.",
                driveErr instanceof Error ? driveErr.message : driveErr,
              );
              useDrive = false;
              attachmentRows = photos.map((photo, position) => ({
                mimeType: photo.mimeType,
                data: photo.data,
                position,
              }));
            } else {
              throw driveErr;
            }
          }
        } else {
          console.warn(
            "[tickets] Drive not configured — storing photos in DB",
          );
          attachmentRows = photos.map((photo, position) => ({
            mimeType: photo.mimeType,
            data: photo.data,
            position,
          }));
        }
      }

      const row = await prisma.bugTicket.create({
        data: {
          code,
          title: input.title,
          system: input.system,
          team: input.team,
          branch: input.branch,
          priority: input.priority,
          description: input.description,
          reporterId: user.id,
          reporterName: actorName,
          hasPhoto: photos.length > 0,
          ...(attachmentRows.length
            ? {
                attachments: {
                  createMany: {
                    data: attachmentRows.map((row) => ({
                      mimeType: row.mimeType,
                      data: Uint8Array.from(row.data),
                      position: row.position,
                      ...(row.driveFileId
                        ? { driveFileId: row.driveFileId }
                        : {}),
                    })),
                  },
                },
              }
            : {}),
          history: {
            create: {
              status: "open",
              note: "Tạo ticket",
              actorName,
            },
          },
        },
        select: bugListSelect,
      });

      notifyTicketTabs(user.id);

      // Every new ticket → Ops Gmail; urgent also alerts admin@.
      after(() => {
        void notifyNewTicket({
          code: row.code,
          title: row.title,
          system: row.system,
          team: row.team,
          branch: row.branch,
          reporterName: row.reporterName,
          priority: row.priority,
          description: input.description,
        });
        if (input.priority === "urgent") {
          void notifyUrgentTicket({
            code: row.code,
            title: row.title,
            system: row.system,
            team: row.team,
            branch: row.branch,
            reporterName: row.reporterName,
            description: input.description,
          });
        }
      });

      return serializeBugRow(row);
    } catch (err) {
      if (driveFileIds.length) {
        await Promise.all(
          driveFileIds.map((fileId) =>
            deleteTicketPhoto(fileId).catch((deleteErr) => {
              console.error("[tickets] orphan Drive cleanup failed", fileId, deleteErr);
            }),
          ),
        );
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        continue; // code collision, retry with a fresh suffix
      }
      throw err;
    }
  }
  throw new TicketError("SERVER_ERROR");
}

export async function updateBug(
  user: SessionUser,
  id: string,
  input: z.infer<typeof bugUpdateSchema>,
) {
  const actorName = displayName(user);
  const previous = await prisma.bugTicket.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!previous) throw new TicketError("NOT_FOUND");
  try {
    await prisma.bugTicket.update({
      where: { id },
      data: {
        status: input.status,
        priority: input.priority,
        owner: input.owner,
        resolution: input.resolution,
        history: {
          create: {
            status: input.status,
            owner: input.owner,
            note: input.resolution,
            actorName,
          },
        },
      },
      select: { id: true },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new TicketError("NOT_FOUND");
    }
    throw err;
  }
  const detail = await getBugDetail(id);

  // Moving a ticket into "review" emails Ops (once per transition).
  if (input.status === "review" && previous.status !== "review") {
    after(() =>
      notifyTicketReview({
        code: detail.code,
        title: detail.title,
        system: detail.system,
        team: detail.team,
        branch: detail.branch,
        reporterName: detail.reporterName,
        priority: detail.priority,
        owner: detail.owner,
        resolution: detail.resolution,
        actorName,
      }),
    );
  }
  return detail;
}

/** One photo blob. Without `photoId`, returns the ticket's first photo. */
export async function getBugAttachment(id: string, photoId?: string) {
  const row = photoId
    ? await prisma.bugTicketAttachment.findUnique({
        where: { id: photoId },
        select: {
          ticketId: true,
          mimeType: true,
          data: true,
          driveFileId: true,
        },
      })
    : await prisma.bugTicketAttachment.findFirst({
        where: { ticketId: id },
        orderBy: { position: "asc" },
        select: {
          ticketId: true,
          mimeType: true,
          data: true,
          driveFileId: true,
        },
      });
  if (!row || row.ticketId !== id) throw new TicketError("NOT_FOUND");

  if (row.driveFileId) {
    const { downloadTicketPhoto, isTicketDriveConfigured } = await import(
      "@/lib/tickets/drive"
    );
    if (!isTicketDriveConfigured()) throw new TicketError("SERVER_ERROR");
    try {
      const file = await downloadTicketPhoto(row.driveFileId);
      return {
        ticketId: row.ticketId,
        mimeType: file.mimeType || row.mimeType,
        data: file.data,
      };
    } catch (err) {
      console.error("[tickets] Drive download failed", row.driveFileId, err);
      throw new TicketError("NOT_FOUND");
    }
  }

  return {
    ticketId: row.ticketId,
    mimeType: row.mimeType,
    data: Buffer.from(row.data),
  };
}

// ---------------------------------------------------------------------------
// Feature announcements
// ---------------------------------------------------------------------------

const FEATURE_LIMIT = 100;

function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function featureWhere(q: Pick<TicketListQuery, "month" | "q">) {
  const where: Prisma.FeatureAnnouncementWhereInput = {};
  if (q.month) where.createdAt = monthRange(q.month);
  if (q.q) {
    const contains = { contains: q.q, mode: "insensitive" as const };
    where.OR = [
      { title: contains },
      { system: contains },
      { authorName: contains },
      { description: contains },
    ];
  }
  return where;
}

type FeatureRow = {
  id: string;
  title: string;
  system: string;
  version: string;
  effectiveDate: Date;
  authorName: string;
  description: string;
  guide: string;
  url: string;
  createdAt: Date;
  reads?: { userId: string }[];
};

function serializeFeature(row: FeatureRow) {
  const { reads, effectiveDate, createdAt, ...rest } = row;
  return {
    ...rest,
    effectiveDate: dateOnly(effectiveDate),
    createdAt: createdAt.toISOString(),
    read: (reads?.length ?? 0) > 0,
  };
}

export async function listFeatures(
  user: SessionUser,
  q: Pick<TicketListQuery, "month" | "q">,
) {
  const where = featureWhere(q);
  const [rows, unread] = await Promise.all([
    prisma.featureAnnouncement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: FEATURE_LIMIT,
      select: {
        id: true,
        title: true,
        system: true,
        version: true,
        effectiveDate: true,
        authorName: true,
        description: true,
        guide: true,
        url: true,
        createdAt: true,
        reads: { where: { userId: user.id }, select: { userId: true } },
      },
    }),
    prisma.featureAnnouncement.count({
      where: { reads: { none: { userId: user.id } } },
    }),
  ]);
  const total =
    rows.length === FEATURE_LIMIT
      ? await prisma.featureAnnouncement.count({ where })
      : rows.length;
  return { items: rows.map(serializeFeature), total, unread };
}

export async function createFeature(
  user: SessionUser,
  input: z.infer<typeof featureSchema>,
) {
  const row = await prisma.featureAnnouncement.create({
    data: {
      ...input,
      effectiveDate: new Date(`${input.effectiveDate}T00:00:00.000Z`),
      authorId: user.id,
      authorName: displayName(user),
    },
    select: { id: true },
  });
  notifyTicketTabs();
  return row;
}

export async function updateFeature(
  id: string,
  input: z.infer<typeof featureSchema>,
) {
  try {
    await prisma.$transaction([
      prisma.featureAnnouncement.update({
        where: { id },
        data: {
          ...input,
          effectiveDate: new Date(`${input.effectiveDate}T00:00:00.000Z`),
        },
        select: { id: true },
      }),
      // Edited announcements become unread again for everyone.
      prisma.featureRead.deleteMany({ where: { announcementId: id } }),
    ]);
    notifyTicketTabs();
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new TicketError("NOT_FOUND");
    }
    throw err;
  }
}

export async function deleteFeature(id: string) {
  try {
    await prisma.featureAnnouncement.delete({
      where: { id },
      select: { id: true },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new TicketError("NOT_FOUND");
    }
    throw err;
  }
}

export async function setFeatureRead(
  user: SessionUser,
  id: string,
  read: boolean,
) {
  const exists = await prisma.featureAnnouncement.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!exists) throw new TicketError("NOT_FOUND");
  if (read) {
    await prisma.featureRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId: user.id } },
      update: {},
      create: { announcementId: id, userId: user.id },
    });
  } else {
    await prisma.featureRead.deleteMany({
      where: { announcementId: id, userId: user.id },
    });
  }
}

/** Opening the features tab counts as read for every current announcement. */
export async function markAllFeaturesRead(user: SessionUser) {
  const unread = await prisma.featureAnnouncement.findMany({
    where: { reads: { none: { userId: user.id } } },
    select: { id: true },
    take: FEATURE_LIMIT,
  });
  if (unread.length === 0) return { marked: 0 };
  await prisma.featureRead.createMany({
    data: unread.map((row) => ({
      announcementId: row.id,
      userId: user.id,
    })),
    skipDuplicates: true,
  });
  return { marked: unread.length };
}

// ---------------------------------------------------------------------------
// Archive + export
// ---------------------------------------------------------------------------

export async function listArchiveMonths() {
  const [bugs, features] = await Promise.all([
    prisma.$queryRaw<{ m: string; n: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM') AS m,
             count(*)::int AS n
      FROM "BugTicket" GROUP BY 1`,
    prisma.$queryRaw<{ m: string; n: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM') AS m,
             count(*)::int AS n
      FROM "FeatureAnnouncement" GROUP BY 1`,
  ]);
  const map = new Map<string, { month: string; bugs: number; features: number }>();
  for (const r of bugs) {
    map.set(r.m, { month: r.m, bugs: r.n, features: 0 });
  }
  for (const r of features) {
    const cur = map.get(r.m) ?? { month: r.m, bugs: 0, features: 0 };
    cur.features = r.n;
    map.set(r.m, cur);
  }
  return [...map.values()].sort((a, b) => b.month.localeCompare(a.month));
}

const EXPORT_LIMIT = 5000;

export async function exportRows(q: TicketListQuery, scope: { bugs: boolean; features: boolean }) {
  const [bugs, features] = await Promise.all([
    !scope.bugs ? [] : prisma.bugTicket.findMany({
      where: bugWhere(q),
      orderBy: { createdAt: "desc" },
      take: EXPORT_LIMIT,
      select: {
        ...bugListSelect,
        description: true,
        resolution: true,
      },
    }),
    // Features have no team/status; only month + text search apply.
    !scope.features || q.team || q.status
      ? Promise.resolve([])
      : prisma.featureAnnouncement.findMany({
          where: featureWhere(q),
          orderBy: { createdAt: "desc" },
          take: EXPORT_LIMIT,
          select: {
            id: true,
            title: true,
            system: true,
            authorName: true,
            description: true,
            guide: true,
            createdAt: true,
          },
        }),
  ]);
  return { bugs, features };
}
