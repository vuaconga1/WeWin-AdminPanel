import "server-only";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { parseDeskInbound } from "@/lib/zalo-desk/media-parse";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import { toConversationDto, upsertInboundMessage } from "@/lib/zalo-desk/store";

async function withDeadline<T>(request: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request.catch(() => null),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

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
  missingAttachmentIds?: string[];
  anchor?: Promise<string | null | undefined>;
}): Promise<{ inserted: number; updated: number }> {
  const count = Math.min(Math.max(opts.count ?? 50, 1), 80);
  let inserted = 0;
  let updated = 0;
  const title = (opts.title || opts.threadId).slice(0, 120);

  try {
    const history = await withDeadline(
      opts.api.getGroupChatHistory(opts.threadId, { count }), 6000,
    );
    const messages = (history?.groupMsgs ?? []).map(message => ({
      message, parsed: parseDeskInbound(message.data),
    }));
    // Phone rows often only have cliMsgId. Match that exact ID before repairing
    // a missing attachment from the alternate cloud history endpoint.
    const missing = new Set(opts.missingAttachmentIds);
    for (const { message, parsed } of messages) {
      if (parsed.mediaUrl) {
        missing.delete(String(message.data.cliMsgId));
      }
    }
    if (missing.size) {
      const older = await withDeadline(
        opts.api.getGroupChatHistory(opts.threadId, {
          count, useOldEndpoint: true, maxPages: 1,
        }), 5000,
      );
      const anchor = await opts.anchor;
      const surrounding = anchor && !older?.groupMsgs?.length
        ? await withDeadline(opts.api.getGroupCloudMessageJump(opts.threadId, anchor, count), 3000)
        : null;
      for (const message of [...(older?.groupMsgs ?? []), ...(surrounding?.groupMsgs ?? [])]) {
        if (!missing.has(String(message.data.cliMsgId))) continue;
        const parsed = parseDeskInbound(message.data);
        if (parsed.mediaUrl) messages.push({ message, parsed });
      }
    }
    const ids = [...new Set(messages.flatMap(({ parsed }) =>
      parsed.stickerId && parsed.mediaUrl?.includes("emoticon/sticker") ? [parsed.stickerId] : []
    ))].slice(0, 8);
    const details = ids.length
      ? await withDeadline(opts.api.getStickersDetail(ids), 2500)
      : null;
    for (const { message, parsed } of messages) {
      const data = message.data ?? {};
      const fromId = String(data.uidFrom ?? data.userId ?? "");
      const fromName = String(data.dName ?? fromId);
      const sticker = details?.find(d => d.id === parsed.stickerId);
      const url = sticker?.stickerWebpUrl || sticker?.stickerUrl;
      if (url && /^https?:\/\//i.test(url)) parsed.mediaUrl = url;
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
        thumbUrl: parsed.thumbUrl,
        meta: parsed.meta,
        zaloMsgId: data.msgId ? String(data.msgId) : undefined,
        cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
        sentAt: new Date(Number(data.ts ?? Date.now())),
        isSelf: Boolean(message.isSelf) || (fromId !== "" && fromId === opts.api.getOwnId()),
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
