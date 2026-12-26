import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { withSyncTimeout } from "./sync-timeout";
import { ZaloDeskThreadType } from "@prisma/client";
import { ThreadType, type API, type Message } from "zca-js";
import { prisma } from "@/lib/db";
import { parseDeskInbound } from "@/lib/zalo-desk/media-parse";
import { publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import {
  leanAccountSelect,
  toAccountDto,
  upsertInboundMessage,
} from "@/lib/zalo-desk/store";

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskHistorySync: Map<string, AbortController> | undefined;
}

const DEFAULT_HISTORY_DAYS = 30;
const MAX_PAGES_PER_TYPE = 40;

function historyDays(): number {
  const n = Number(process.env.ZALO_DESK_HISTORY_DAYS || DEFAULT_HISTORY_DAYS);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_HISTORY_DAYS;
  return Math.min(Math.floor(n), 90);
}

function syncMap(): Map<string, AbortController> {
  if (!globalThis.__zaloDeskHistorySync) {
    globalThis.__zaloDeskHistorySync = new Map();
  }
  return globalThis.__zaloDeskHistorySync;
}

export function cancelHistorySync(accountId: string): void {
  syncMap().get(accountId)?.abort();
  syncMap().delete(accountId);
}

async function ingestHistoryMessage(
  accountId: string,
  message: Message,
  cutoffMs: number,
  ownId: string,
  stickerUrls?: Map<number, string>,
): Promise<"ok" | "skip" | "too_old"> {
  const data = message.data ?? {};
  const ts = Number(data.ts ?? Date.now());
  const sentAt = new Date(ts < 1e11 ? ts * 1000 : ts);
  if (Number.isNaN(sentAt.getTime())) return "skip";
  if (sentAt.getTime() < cutoffMs) return "too_old";

  const threadId = String(message.threadId ?? "");
  if (!threadId) return "skip";

  const isGroup = message.type === ThreadType.Group;
  const fromId = String(data.uidFrom ?? data.userId ?? "");
  const isSelf = Boolean(message.isSelf) || (fromId !== "" && fromId === ownId);
  const fromName = String(data.dName ?? fromId);
  const parsed = parseDeskInbound(data);
  const stickerUrl = parsed.stickerId ? stickerUrls?.get(parsed.stickerId) : undefined;
  if (stickerUrl) parsed.mediaUrl = stickerUrl;

  let title: string;
  if (isGroup) {
    title = String(
      (data as { groupName?: string }).groupName ?? data.dName ?? threadId,
    );
  } else if (isSelf) {
    title = threadId;
  } else {
    title = fromName || threadId;
  }

  const result = await upsertInboundMessage({
    accountId,
    threadId,
    threadType: isGroup ? ZaloDeskThreadType.GROUP : ZaloDeskThreadType.USER,
    title,
    fromId: fromId || "unknown",
    fromName: fromName || fromId || "unknown",
    body: parsed.body,
    mediaUrl: parsed.mediaUrl,
    mediaType: parsed.mediaType,
    thumbUrl: parsed.thumbUrl,
    meta: parsed.meta,
    zaloMsgId: data.msgId ? String(data.msgId) : undefined,
    cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
    sentAt,
    isSelf,
    countAsUnread: false,
    silent: true,
  });
  return result === "inserted" ? "ok" : "skip";
}

async function publishCatchUpAccount(accountId: string): Promise<void> {
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: leanAccountSelect,
  });
  if (!row) return;
  const { phoneSyncExtras } = await import("@/lib/zalo-desk/phone-sync");
  publishDeskAccountStatus({
    account: toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(accountId),
      ...phoneSyncExtras(accountId),
    }),
    // Catch-up status push does not change QR; omit to avoid session-manager cycle.
    qrImageBase64: null,
  });
}

type Page = { messages: Message[]; more: boolean };

function requestPage(api: API, type: ThreadType, cursor: string | null, signal: AbortSignal) {
  return new Promise<Page | null>((resolve) => {
    if (signal.aborted) return resolve(null);
    const finish = (page: Page | null) => {
      clearTimeout(timer);
      api.listener.off("old_messages", receive);
      signal.removeEventListener("abort", cancel);
      resolve(page);
    };
    const cancel = () => finish(null);
    const receive = (messages: Message[], kind: ThreadType, more?: boolean) => {
      if (kind === type) finish({ messages, more: Boolean(more) });
    };
    const timer = setTimeout(cancel, 12_000);
    signal.addEventListener("abort", cancel, { once: true });
    api.listener.on("old_messages", receive);
    try {
      api.listener.requestOldMessages(type, cursor);
    } catch {
      cancel();
    }
  });
}

/** Called only after cipher_key, including automatic WS reconnects. */
export async function startConnectHistoryCatchUp(accountId: string, api: API): Promise<void> {
  if (process.env.ZALO_DESK_HISTORY_SYNC === "0" || isHistorySyncRunning(accountId)) return;
  const run = new AbortController();
  const { signal } = run;
  syncMap().set(accountId, run);
  const cutoff = Date.now() - historyDays() * 86_400_000;
  const ownId = api.getOwnId() ?? "";
  let inserted = 0;
  let failed = 0;
  const deadline = setTimeout(() => run.abort(), 90_000);
  void publishCatchUpAccount(accountId).catch(() => undefined);

  let writes = Promise.resolve();
  function ingest(messages: Message[]) {
    const batch = writes.then(() => writeBatch(messages));
    writes = batch.then(() => undefined, () => undefined);
    return batch;
  }

  async function writeBatch(messages: Message[]) {
    const stickerIds = [...new Set(messages.flatMap((message) => {
      const parsed = parseDeskInbound(message.data ?? {});
      return parsed.stickerId && (!parsed.mediaUrl || parsed.mediaUrl.includes("emoticon/sticker"))
        ? [parsed.stickerId] : [];
    }))].slice(0, 12);
    const stickerUrls = new Map<number, string>();
    if (stickerIds.length) {
      try {
        const details = await Promise.race([
          api.getStickersDetail(stickerIds),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        for (const detail of details ?? []) {
          const url = (detail.stickerWebpUrl || detail.stickerUrl || "").trim();
          if (url.startsWith("http")) stickerUrls.set(detail.id, url);
        }
      } catch {
        /* keep the CDN fallback already on the parsed sticker */
      }
    }
    let tooOld = false;
    for (const message of messages) {
      if (signal.aborted) break;
      try {
        const result = await ingestHistoryMessage(accountId, message, cutoff, ownId, stickerUrls);
        if (result === "ok") inserted++;
        if (result === "too_old") tooOld = true;
      } catch {
        failed++;
      }
    }
    return tooOld;
  }

  async function pull(type: ThreadType) {
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let n = 0; n < MAX_PAGES_PER_TYPE && !signal.aborted; n++) {
      let page = await requestPage(api, type, cursor, signal);
      if (!page || (!n && !page.messages.length && firstSync)) {
        // A freshly authenticated socket may have an empty queue on its first request.
        await delay(4000, undefined, { signal });
        page = await requestPage(api, type, cursor, signal);
      }
      if (!page) return false;
      const tooOld = await ingest(page.messages);
      if (tooOld || !page.more || !page.messages.length) return true;
      const last = page.messages[page.messages.length - 1].data;
      // zca-js uses actionId for lastId. A repeated cursor must not loop.
      cursor = String(last.actionId || last.msgId || "");
      if (!cursor || seen.has(cursor)) return false;
      seen.add(cursor);
      await delay(400, undefined, { signal });
    }
    return false;
  }

  let firstSync = false;
  try {
    const row = await prisma.zaloDeskAccount.findUnique({
      where: { id: accountId },
      select: { historySyncedAt: true, zaloOwnId: true },
    });
    if (!row || signal.aborted) return;
    firstSync = !row.historySyncedAt;
    // Register both WS requests immediately. Preload is optional and already
    // includes pageMessages in messages. Serialize DB writes across sources.
    const user = pull(ThreadType.User);
    const group = pull(ThreadType.Group);
    const preload = withSyncTimeout(Promise.resolve().then(() => api.preloadConversations({})), 12_000)
      .then(batch => ingest(batch.messages ?? []))
      .catch(() => undefined);
    const [userDone, groupDone] = await Promise.all([user, group, preload]);
    if (signal.aborted) return;
    if (userDone && groupDone && !failed) {
      const now = new Date();
      await prisma.zaloDeskAccount.updateMany({
        where: { id: accountId, zaloOwnId: row.zaloOwnId, status: "CONNECTED" },
        data: {
          lastCatchUpAt: now,
          lastCatchUpInserted: inserted,
          ...(firstSync ? { historySyncedAt: now } : {}),
        },
      });
    } else {
      console.warn("[zalo-desk] partial history", accountId, { userDone, groupDone, inserted, failed });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    clearTimeout(deadline);
    run.abort();
    if (syncMap().get(accountId) === run) {
      syncMap().delete(accountId);
      await publishCatchUpAccount(accountId);
    }
  }
}

export function getHistoryDays(): number {
  return historyDays();
}

export function isHistorySyncRunning(accountId: string): boolean {
  return syncMap().has(accountId);
}
