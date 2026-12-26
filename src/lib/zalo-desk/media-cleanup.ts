import "server-only";
import { prisma } from "@/lib/db";

/** Default: ~2 months — clear CDN pointers, keep message text forever. */
const DEFAULT_MEDIA_RETENTION_DAYS = 60;

export function retentionDays(): number {
  const n = Number(
    process.env.ZALO_DESK_MEDIA_RETENTION_DAYS || DEFAULT_MEDIA_RETENTION_DAYS,
  );
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MEDIA_RETENTION_DAYS;
  return Math.min(Math.floor(n), 365);
}

/**
 * Drop stale mediaUrl pointers (Zalo CDN links) while keeping message text forever.
 * Mimics Zalo's eventual media expiry without deleting chat history rows.
 */
export async function purgeExpiredDeskMediaUrls(opts?: {
  olderThanDays?: number;
  take?: number;
}): Promise<{ cleared: number; olderThanDays: number }> {
  const olderThanDays = opts?.olderThanDays ?? retentionDays();
  const take = Math.min(Math.max(opts?.take ?? 500, 1), 2000);
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);

  const rows = await prisma.zaloDeskMessage.findMany({
    where: {
      OR: [
        { mediaUrl: { not: null } },
        { mediaType: "contact", thumbUrl: { not: null } },
      ],
      sentAt: { lt: cutoff },
    },
    select: { id: true, mediaType: true },
    take,
    orderBy: { sentAt: "asc" },
  });

  if (rows.length === 0) {
    return { cleared: 0, olderThanDays };
  }

  const contacts = rows.filter(row => row.mediaType === "contact").map(row => row.id);
  const other = rows.filter(row => row.mediaType !== "contact").map(row => row.id);
  const results = await prisma.$transaction([
    ...(contacts.length ? [prisma.zaloDeskMessage.updateMany({
      where: { id: { in: contacts }, mediaType: "contact" }, data: { mediaUrl: null, thumbUrl: null },
    })] : []),
    ...(other.length ? [prisma.zaloDeskMessage.updateMany({
      where: { id: { in: other } }, data: { mediaUrl: null },
    })] : []),
  ]);

  return { cleared: results.reduce((sum, result) => sum + result.count, 0), olderThanDays };
}
