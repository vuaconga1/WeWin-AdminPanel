import "server-only";
import { prisma } from "@/lib/db";

type IdRow = {
  id: string;
  zaloMsgId: string | null;
  cliMsgId: string | null;
  sentAt: Date;
  body: string;
  conversationId?: string;
};

/** Merge complementary Zalo IDs from near-duplicate rows (phone sync vs live). */
export function enrichMessageIdFields<T extends IdRow>(rows: T[]): T[] {
  if (rows.length < 2) return rows;
  return rows.map((row) => {
    if (row.zaloMsgId && row.cliMsgId) return row;
    let zaloMsgId = row.zaloMsgId;
    let cliMsgId = row.cliMsgId;
    const t = row.sentAt.getTime();
    const bodyKey = row.body.slice(0, 80);
    for (const other of rows) {
      if (other.id === row.id) continue;
      if (Math.abs(other.sentAt.getTime() - t) > 5_000) continue;
      if (other.body.slice(0, 80) !== bodyKey) continue;
      if (!zaloMsgId && other.zaloMsgId) zaloMsgId = other.zaloMsgId;
      if (!cliMsgId && other.cliMsgId) cliMsgId = other.cliMsgId;
      if (zaloMsgId && cliMsgId) break;
    }
    if (zaloMsgId === row.zaloMsgId && cliMsgId === row.cliMsgId) return row;
    return { ...row, zaloMsgId, cliMsgId };
  });
}

/**
 * Resolve msgId + cliMsgId for a Desk message, merging sibling duplicates when
 * phone-sync and live/cloud rows split the two IDs across rows.
 */
export async function resolveDeskMessageActionIds(opts: {
  conversationId: string;
  messageId: string;
  msgId?: string | null;
  cliMsgId?: string | null;
}): Promise<
  | { ok: true; msgId: string; cliMsgId: string; fromId: string }
  | { ok: false; code: "MESSAGE_NOT_FOUND" | "MISSING_ZALO_MSG_ID" }
> {
  const row = await prisma.zaloDeskMessage.findFirst({
    where: { id: opts.messageId, conversationId: opts.conversationId },
    select: {
      id: true,
      zaloMsgId: true,
      cliMsgId: true,
      sentAt: true,
      body: true,
      fromId: true,
      conversationId: true,
    },
  });
  if (!row) return { ok: false, code: "MESSAGE_NOT_FOUND" };

  let msgId = (opts.msgId || row.zaloMsgId || "").trim();
  let cliMsgId = (opts.cliMsgId || row.cliMsgId || "").trim();

  if (!msgId || !cliMsgId) {
    const windowMs = 5_000;
    const siblings = await prisma.zaloDeskMessage.findMany({
      where: {
        conversationId: opts.conversationId,
        id: { not: row.id },
        sentAt: {
          gte: new Date(row.sentAt.getTime() - windowMs),
          lte: new Date(row.sentAt.getTime() + windowMs),
        },
        body: row.body,
      },
      select: {
        id: true,
        zaloMsgId: true,
        cliMsgId: true,
        sentAt: true,
        body: true,
      },
      take: 8,
    });
    const enriched = enrichMessageIdFields([row, ...siblings])[0]!;
    msgId = msgId || enriched.zaloMsgId || "";
    cliMsgId = cliMsgId || enriched.cliMsgId || "";
  }

  if (!msgId) return { ok: false, code: "MISSING_ZALO_MSG_ID" };
  // Some outbound Desk sends only stored global id; Zalo still accepts a
  // numeric client id — fall back to global id rather than blocking the UI.
  if (!cliMsgId) cliMsgId = msgId;

  return { ok: true, msgId, cliMsgId, fromId: row.fromId };
}
