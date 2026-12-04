import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { FastbotsChatListQuery } from "@/lib/fastbots/schemas";
import {
  expandFastbotsWebhookRecord,
  extractMessagesFromRawPayload,
  extractWebhookRecords,
  peekWebhookSummary,
} from "@/lib/fastbots/normalize";
import type {
  FastbotsChatDetail,
  FastbotsChatListItem,
  FastbotsChatListResult,
  FastbotsWebhookEventSummary,
} from "@/lib/fastbots/types";
import {
  getFastbotsDashboardUrl,
  getFastbotsWebhookSecret,
  getFastbotsWebhookUrl,
} from "@/lib/fastbots/webhook-auth";

/** Channels kept in Chat History (website / API bots only). */
const EXCLUDED_CHANNELS = ["MESSENGER", "FACEBOOK_COMMENT"] as const;
const LIST_PREVIEW_CHARS = 280;

function trimPreview(text: string | null): string | null {
  if (!text || text.length <= LIST_PREVIEW_CHARS) return text;
  return `${text.slice(0, LIST_PREVIEW_CHARS - 1)}…`;
}

function toListItem(
  row: {
    id: string;
    externalId: string;
    contactName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    channel: string | null;
    conversationType: string | null;
    lastMessage: string | null;
    status: FastbotsChatListItem["status"];
    startedAt: Date | null;
    closedAt: Date | null;
    updatedAt: Date;
  },
  truncateMessage = false,
): FastbotsChatListItem {
  return {
    id: row.id,
    externalId: row.externalId,
    contactName: row.contactName?.trim() || "Anonymous visitor",
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    channel: row.channel,
    conversationType: row.conversationType,
    lastMessage: truncateMessage ? trimPreview(row.lastMessage) : row.lastMessage,
    status: row.status,
    startedAt: row.startedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listFastbotsConversations(
  query: FastbotsChatListQuery,
): Promise<FastbotsChatListResult> {
  const q = query.q.trim();
  const hasExplicitChannel = Boolean(query.channel && query.channel !== "ALL");
  const andClauses: Prisma.FastbotsConversationWhereInput[] = [
    {
      NOT: [
        { externalId: { startsWith: "messenger:" } },
        { externalId: { startsWith: "fbcomment:" } },
        { externalId: { startsWith: "seed-" } },
      ],
    },
  ];

  if (!hasExplicitChannel) {
    andClauses.push({
      OR: [
        { channel: null },
        { channel: { notIn: [...EXCLUDED_CHANNELS] } },
      ],
    });
  }

  const where: Prisma.FastbotsConversationWhereInput = { AND: andClauses };

  if (query.status && query.status !== "ALL") {
    where.status = query.status;
  }

  if (hasExplicitChannel) {
    where.channel = query.channel;
  }

  if (q) {
    where.OR = [
      { contactName: { contains: q, mode: "insensitive" } },
      { contactEmail: { contains: q, mode: "insensitive" } },
      { lastMessage: { contains: q, mode: "insensitive" } },
      { externalId: { contains: q, mode: "insensitive" } },
      { channel: { contains: q, mode: "insensitive" } },
      { contactPhone: { contains: q, mode: "insensitive" } },
    ];
  }

  const [total, rows, webhookStatus] = await Promise.all([
    prisma.fastbotsConversation.count({ where }),
    prisma.fastbotsConversation.findMany({
      where,
      orderBy: [{ startedAt: "desc" }, { updatedAt: "desc" }],
      take: query.take,
      skip: query.skip,
      select: {
        id: true,
        externalId: true,
        contactName: true,
        contactEmail: true,
        contactPhone: true,
        channel: true,
        conversationType: true,
        lastMessage: true,
        status: true,
        startedAt: true,
        closedAt: true,
        updatedAt: true,
      },
    }),
    getWebhookDeliveryStatus(),
  ]);

  return {
    items: rows.map((row) => toListItem(row, true)),
    total,
    config: {
      webhookConfigured: Boolean(getFastbotsWebhookSecret()),
      dashboardUrl: getFastbotsDashboardUrl(),
      webhookPath: "/api/webhooks/fastbots",
      webhookUrl: getFastbotsWebhookUrl(),
      webhookStatus,
    },
  };
}

export async function getFastbotsConversationDetail(
  id: string,
): Promise<FastbotsChatDetail | null> {
  const row = await prisma.fastbotsConversation.findUnique({
    where: { id },
    select: {
      id: true,
      externalId: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
      channel: true,
      conversationType: true,
      lastMessage: true,
      status: true,
      startedAt: true,
      closedAt: true,
      updatedAt: true,
      tags: true,
      rawPayload: true,
    },
  });
  if (!row) return null;

  const preferredChannel =
    row.externalId.includes("::")
      ? row.externalId.split("::").slice(1).join("::")
      : row.channel;

  return {
    ...toListItem(row),
    tags: row.tags,
    messages: extractMessagesFromRawPayload(row.rawPayload, preferredChannel),
  };
}

async function upsertNormalized(
  normalized: ReturnType<typeof expandFastbotsWebhookRecord>[number],
  record: Record<string, unknown>,
) {
  await prisma.fastbotsConversation.upsert({
    where: { externalId: normalized.externalId },
    create: {
      externalId: normalized.externalId,
      contactName: normalized.contactName,
      contactEmail: normalized.contactEmail,
      contactPhone: normalized.contactPhone,
      channel: normalized.channel,
      conversationType: normalized.conversationType,
      lastMessage: normalized.lastMessage,
      status: normalized.status,
      startedAt: normalized.startedAt ?? new Date(),
      closedAt: normalized.closedAt,
      tags: normalized.tags,
      rawPayload: record as Prisma.InputJsonValue,
    },
    update: {
      ...(normalized.contactName != null
        ? { contactName: normalized.contactName }
        : {}),
      ...(normalized.contactEmail != null
        ? { contactEmail: normalized.contactEmail }
        : {}),
      ...(normalized.contactPhone != null
        ? { contactPhone: normalized.contactPhone }
        : {}),
      ...(normalized.channel != null ? { channel: normalized.channel } : {}),
      ...(normalized.conversationType != null
        ? { conversationType: normalized.conversationType }
        : {}),
      ...(normalized.lastMessage != null
        ? { lastMessage: normalized.lastMessage }
        : {}),
      ...(normalized.status !== "UNKNOWN" ? { status: normalized.status } : {}),
      ...(normalized.startedAt ? { startedAt: normalized.startedAt } : {}),
      ...(normalized.closedAt ? { closedAt: normalized.closedAt } : {}),
      ...(normalized.tags.length ? { tags: normalized.tags } : {}),
      rawPayload: record as Prisma.InputJsonValue,
    },
  });
}

export async function upsertFastbotsWebhookPayload(
  body: unknown,
): Promise<{ upserted: number; skipped: number }> {
  const records = extractWebhookRecords(body);
  let upserted = 0;
  let skipped = 0;

  for (const record of records) {
    const expanded = expandFastbotsWebhookRecord(record);
    if (!expanded.length) {
      skipped += 1;
      continue;
    }
    for (const normalized of expanded) {
      await upsertNormalized(normalized, record);
      upserted += 1;
    }

    // Drop legacy contact-only row when we expanded into channel chats.
    const channelRows = expanded.filter((r) => r.externalId.includes("::"));
    if (channelRows.length) {
      const contactId = channelRows[0]!.externalId.split("::")[0];
      if (contactId) {
        await prisma.fastbotsConversation.deleteMany({
          where: { externalId: contactId },
        });
      }
    }
  }

  return { upserted, skipped };
}

/** Re-expand rows that still store a full contact.created envelope. */
export async function backfillFastbotsConversationsFromRaw(): Promise<{
  processed: number;
  upserted: number;
}> {
  const rows = await prisma.fastbotsConversation.findMany({
    select: { id: true, rawPayload: true },
    take: 500,
  });
  let upserted = 0;
  for (const row of rows) {
    if (!row.rawPayload) continue;
    const result = await upsertFastbotsWebhookPayload(row.rawPayload);
    upserted += result.upserted;
  }
  return { processed: rows.length, upserted };
}

export type FastbotsWebhookOutcome =
  | "ACCEPTED"
  | "SKIPPED"
  | "INVALID_INPUT"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "SERVER_ERROR";

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

/**
 * Best-effort delivery audit — FastBots only fires contact.created /
 * contact.updated, so a missing conversation is usually a send-side gap,
 * not a parse bug. This table makes that visible in the Admin UI.
 * Never stores the secret or the raw payload. Never throws.
 */
export async function recordWebhookEvent(input: {
  outcome: FastbotsWebhookOutcome;
  raw?: unknown;
  bodyBytes?: number | null;
  upserted?: number | null;
  skipped?: number | null;
  clientIp?: string | null;
}): Promise<void> {
  try {
    const summary =
      input.raw != null
        ? peekWebhookSummary(input.raw)
        : { eventType: null, externalId: null, channel: null };
    await prisma.fastbotsWebhookEvent.create({
      data: {
        outcome: input.outcome,
        eventType: summary.eventType,
        externalId: summary.externalId,
        channel: summary.channel,
        bodyBytes: input.bodyBytes ?? null,
        upserted: input.upserted ?? null,
        skipped: input.skipped ?? null,
        ipHash: hashIp(input.clientIp ?? null),
      },
    });
  } catch (error) {
    console.error("[fastbots-webhook-audit]", error);
  }
}

export async function getRecentWebhookEvents(
  take = 10,
): Promise<FastbotsWebhookEventSummary[]> {
  const rows = await prisma.fastbotsWebhookEvent.findMany({
    orderBy: [{ receivedAt: "desc" }],
    take: Math.min(Math.max(take, 1), 50),
    select: {
      id: true,
      receivedAt: true,
      outcome: true,
      eventType: true,
      externalId: true,
      channel: true,
      upserted: true,
      skipped: true,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    receivedAt: row.receivedAt.toISOString(),
    outcome: row.outcome,
    eventType: row.eventType,
    externalId: row.externalId,
    channel: row.channel,
    upserted: row.upserted,
    skipped: row.skipped,
  }));
}

async function getWebhookDeliveryStatus(): Promise<{
  lastReceivedAt: string | null;
  lastOutcome: string | null;
  recent: FastbotsWebhookEventSummary[];
}> {
  try {
    const recent = await getRecentWebhookEvents(10);
    const last = recent[0];
    return {
      lastReceivedAt: last?.receivedAt ?? null,
      lastOutcome: last?.outcome ?? null,
      recent,
    };
  } catch (error) {
    console.error("[fastbots-webhook-status]", error);
    return { lastReceivedAt: null, lastOutcome: null, recent: [] };
  }
}
