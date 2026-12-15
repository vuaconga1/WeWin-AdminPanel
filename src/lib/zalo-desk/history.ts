import "server-only";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { parseDeskMessageContent } from "@/lib/zalo-desk/media-parse";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import { toConversationDto, upsertInboundMessage } from "@/lib/zalo-desk/store";

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskGroupHistoryCooldown: Map<string, number> | undefined;
}

const GROUP_HISTORY_COOLDOWN_MS = 30_000;

function groupHistoryCooldown(): Map<string, number> {
  if (!globalThis.__zaloDeskGroupHistoryCooldown) {
    globalThis.__zaloDeskGroupHistoryCooldown = new Map();
  }
  return globalThis.__zaloDeskGroupHistoryCooldown;
}

/** True when a soft pull is allowed (not within cooldown). */
export function canPullGroupChatHistory(conversationId: string): boolean {
  const until = groupHistoryCooldown().get(conversationId) ?? 0;
  return Date.now() >= until;
}

export function markGroupChatHistoryPulled(conversationId: string): void {
  groupHistoryCooldown().set(
    conversationId,
    Date.now() + GROUP_HISTORY_COOLDOWN_MS,
  );
}

/**
 * Pull recent group messages via zca-js. DM history is not exposed by the library.
 * Idempotent on zaloMsgId; does not bump unread. Backfills media/direction on hits.
 */
export async function syncGroupChatHistory(opts: {
  api: API;
  accountId: string;
  conversationId: string;
  threadId: string;
  /** Keep existing group title; do not overwrite with sender names. */
  title?: string;
  count?: number;
}): Promise<{ inserted: number; updated: number }> {
  const count = Math.min(Math.max(opts.count ?? 50, 1), 80);
  let inserted = 0;
  let updated = 0;
  const title = (opts.title || opts.threadId).slice(0, 120);

  try {
    const history = await opts.api.getGroupChatHistory(opts.threadId, {
      count,
    });
    const msgs = history?.groupMsgs ?? [];
    for (const message of msgs) {
      const data = message.data ?? {};
      const fromId = String(data.uidFrom ?? data.userId ?? "");
      const fromName = String(data.dName ?? fromId);
      const parsed = parseDeskMessageContent(data);
      const result = await upsertInboundMessage({
        accountId: opts.accountId,
        threadId: opts.threadId,
        threadType: ZaloDeskThreadType.GROUP,
        title,
        fromId: fromId || "unknown",
        fromName,
        body: parsed.body,
        mediaUrl: parsed.mediaUrl,
        mediaType: parsed.mediaType,
        zaloMsgId: data.msgId ? String(data.msgId) : undefined,
        cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
        sentAt: new Date(Number(data.ts ?? Date.now())),
        isSelf: Boolean(message.isSelf),
        countAsUnread: false,
        silent: true,
      });
      if (result === "inserted") inserted += 1;
      else if (result === "updated") updated += 1;
    }
  } catch (err) {
    console.warn("[zalo-desk] group history sync soft-fail", opts.threadId, err);
    return { inserted, updated };
  }

  if (inserted > 0 || updated > 0) {
    const fresh = await prisma.zaloDeskConversation.findUnique({
      where: { id: opts.conversationId },
    });
    if (fresh) publishDeskConversationUpsert(toConversationDto(fresh));
  }
  return { inserted, updated };
}
