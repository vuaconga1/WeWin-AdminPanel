import "server-only";
import { ZaloDeskThreadType } from "@prisma/client";
import { ThreadType, type API, type Message } from "zca-js";
import { prisma } from "@/lib/db";
import { parseDeskMessageContent } from "@/lib/zalo-desk/media-parse";
import { publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import {
  leanAccountSelect,
  toAccountDto,
  upsertInboundMessage,
} from "@/lib/zalo-desk/store";

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskHistorySync: Map<string, HistorySyncState> | undefined;
  // eslint-disable-next-line no-var
  var __zaloDeskCatchUpCooldown: Map<string, number> | undefined;
}

type HistorySyncState = {
  running: boolean;
  cutoffMs: number;
  pagesUser: number;
  pagesGroup: number;
  inserted: number;
  userDone: boolean;
  groupDone: boolean;
  /** First connect for this nick — mark historySyncedAt when catch-up ends. */
  markFirstSync: boolean;
};

const DEFAULT_HISTORY_DAYS = 30;
const MAX_PAGES_PER_TYPE = 40;
/** Skip re-kick when a prior empty-queue/timeout left a short cooldown. */
const EMPTY_QUEUE_COOLDOWN_MS = 20_000;

function historyDays(): number {
  const n = Number(process.env.ZALO_DESK_HISTORY_DAYS || DEFAULT_HISTORY_DAYS);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_HISTORY_DAYS;
  return Math.min(Math.floor(n), 90);
}

function syncMap(): Map<string, HistorySyncState> {
  if (!globalThis.__zaloDeskHistorySync) {
    globalThis.__zaloDeskHistorySync = new Map();
  }
  return globalThis.__zaloDeskHistorySync;
}

function cooldownMap(): Map<string, number> {
  if (!globalThis.__zaloDeskCatchUpCooldown) {
    globalThis.__zaloDeskCatchUpCooldown = new Map();
  }
  return globalThis.__zaloDeskCatchUpCooldown;
}

/** Drop in-flight catch-up so a nick identity switch cannot keep writing old state. */
export function cancelHistorySync(accountId: string): void {
  syncMap().delete(accountId);
}

function cutoffDate(): Date {
  return new Date(Date.now() - historyDays() * 86_400_000);
}

async function ingestHistoryMessage(
  accountId: string,
  message: Message,
  cutoffMs: number,
): Promise<"ok" | "skip" | "too_old"> {
  const data = message.data ?? {};
  const sentAt = new Date(Number(data.ts ?? Date.now()));
  if (Number.isNaN(sentAt.getTime())) return "skip";
  if (sentAt.getTime() < cutoffMs) return "too_old";

  const threadId = String(message.threadId ?? "");
  if (!threadId) return "skip";

  const isGroup = message.type === ThreadType.Group;
  const isSelf = Boolean(message.isSelf);
  const fromId = String(data.uidFrom ?? data.userId ?? "");
  const fromName = String(data.dName ?? fromId);
  const parsed = parseDeskMessageContent(data);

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
    zaloMsgId: data.msgId ? String(data.msgId) : undefined,
    cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
    sentAt,
    isSelf,
    countAsUnread: false,
    silent: true,
  });
  return result === "inserted" || result === "updated" ? "ok" : "skip";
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

async function markCatchUpFinished(
  accountId: string,
  state: HistorySyncState,
): Promise<void> {
  await prisma.zaloDeskAccount.update({
    where: { id: accountId },
    data: {
      lastCatchUpAt: new Date(),
      lastCatchUpInserted: state.inserted,
      ...(state.markFirstSync ? { historySyncedAt: new Date() } : {}),
    },
  });
  await publishCatchUpAccount(accountId);
}

function maybeFinish(accountId: string, state: HistorySyncState): void {
  if (!state.userDone || !state.groupDone) return;
  if (!state.running) return;
  state.running = false;
  cooldownMap().delete(accountId);

  void markCatchUpFinished(accountId, state)
    .then(() => {
      console.info(
        `[zalo-desk] catch-up done account=${accountId} inserted=${state.inserted} first=${state.markFirstSync}`,
      );
    })
    .catch((err) => {
      console.warn("[zalo-desk] mark catch-up finished failed", accountId, err);
    });
}

function markEmptyQueueCooldown(accountId: string): void {
  cooldownMap().set(accountId, Date.now() + EMPTY_QUEUE_COOLDOWN_MS);
}

/**
 * Every connect: preload last msgs + WS offline queue (User+Group).
 *
 * Zalo only exposes a short offline catch-up queue (not arbitrary N-day export).
 * Desk keeps everything received while the nick is connected; groups can also
 * soft-pull via getGroupChatHistory when a thread is opened.
 *
 * `historySyncedAt` is set once after the first catch-up finishes (UI banner).
 * `lastCatchUpAt` / `lastCatchUpInserted` update on every successful catch-up.
 */
export async function startConnectHistoryCatchUp(
  accountId: string,
  api: API,
): Promise<void> {
  const enabled = process.env.ZALO_DESK_HISTORY_SYNC !== "0";
  if (!enabled) {
    console.info("[zalo-desk] history sync disabled by env", accountId);
    return;
  }

  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: { historySyncedAt: true },
  });
  if (!row) return;

  const map = syncMap();
  const existing = map.get(accountId);
  if (existing?.running) return;

  const cooldownUntil = cooldownMap().get(accountId) ?? 0;
  const now = Date.now();
  if (cooldownUntil > now && row.historySyncedAt) {
    console.info(
      `[zalo-desk] catch-up cooldown account=${accountId} waitMs=${cooldownUntil - now}`,
    );
    return;
  }

  const markFirstSync = !row.historySyncedAt;
  const cutoff = cutoffDate();
  const state: HistorySyncState = {
    running: true,
    cutoffMs: cutoff.getTime(),
    pagesUser: 0,
    pagesGroup: 0,
    inserted: 0,
    userDone: false,
    groupDone: false,
    markFirstSync,
  };
  map.set(accountId, state);
  console.info(
    `[zalo-desk] history catch-up start account=${accountId} first=${markFirstSync} cutoff=${cutoff.toISOString()}`,
  );

  void publishCatchUpAccount(accountId).catch(() => undefined);

  try {
    const preload = await api.preloadConversations({});
    const batch = [
      ...(preload.messages ?? []),
      ...(preload.pageMessages ?? []),
    ];
    console.info(
      `[zalo-desk] preloadConversations got ${batch.length} msgs account=${accountId}`,
    );
    for (const msg of batch) {
      const r = await ingestHistoryMessage(accountId, msg, state.cutoffMs);
      if (r === "ok") state.inserted += 1;
    }
  } catch (err) {
    console.warn("[zalo-desk] preloadConversations soft-fail", accountId, err);
  }

  const onOld = async (
    messages: Message[],
    type: ThreadType,
    hasMore?: boolean,
  ) => {
    const st = syncMap().get(accountId);
    if (!st?.running) return;

    let hitTooOld = false;
    for (const msg of messages) {
      const r = await ingestHistoryMessage(accountId, msg, st.cutoffMs);
      if (r === "ok") st.inserted += 1;
      if (r === "too_old") hitTooOld = true;
    }

    const isUser = type === ThreadType.User;
    if (isUser) st.pagesUser += 1;
    else st.pagesGroup += 1;

    console.info(
      `[zalo-desk] old_messages type=${isUser ? "user" : "group"} n=${messages.length} hasMore=${Boolean(hasMore)} inserted=${st.inserted} account=${accountId}`,
    );

    const pages = isUser ? st.pagesUser : st.pagesGroup;
    const pageCap = pages >= MAX_PAGES_PER_TYPE;
    const continuePull =
      Boolean(hasMore) && !hitTooOld && !pageCap && messages.length > 0;

    if (continuePull) {
      const last = messages[messages.length - 1];
      const cursor =
        String(
          last.data.msgId ??
            (last.data as { actionId?: string }).actionId ??
            "",
        ) || null;
      try {
        await new Promise((r) => setTimeout(r, 400));
        api.listener.requestOldMessages(type, cursor);
      } catch (err) {
        console.warn("[zalo-desk] requestOldMessages page fail", type, err);
        if (isUser) st.userDone = true;
        else st.groupDone = true;
        maybeFinish(accountId, st);
      }
      return;
    }

    // Empty first page with hasMore=false often means WS queue was empty /
    // not ready — don't permanently mark first-sync if nothing ingested.
    if (messages.length === 0 && st.inserted === 0 && st.markFirstSync) {
      if (isUser) st.userDone = true;
      else st.groupDone = true;
      if (st.userDone && st.groupDone) {
        st.running = false;
        syncMap().delete(accountId);
        markEmptyQueueCooldown(accountId);
        console.warn(
          `[zalo-desk] history sync got empty queue — will retry next connect account=${accountId}`,
        );
        void publishCatchUpAccount(accountId).catch(() => undefined);
      }
      return;
    }

    if (isUser) st.userDone = true;
    else st.groupDone = true;
    maybeFinish(accountId, st);
  };

  try {
    api.listener.removeAllListeners("old_messages");
  } catch {
    /* ignore */
  }

  api.listener.on("old_messages", (messages, type, hasMore) => {
    void onOld(messages, type, hasMore);
  });

  const kick = () => {
    try {
      console.info(`[zalo-desk] requestOldMessages kick account=${accountId}`);
      api.listener.requestOldMessages(ThreadType.User);
      api.listener.requestOldMessages(ThreadType.Group);
    } catch (err) {
      console.warn("[zalo-desk] requestOldMessages kick fail", accountId, err);
      state.running = false;
      syncMap().delete(accountId);
      markEmptyQueueCooldown(accountId);
      void publishCatchUpAccount(accountId).catch(() => undefined);
    }
  };

  let kicked = false;
  const safeKick = () => {
    if (kicked) return;
    kicked = true;
    const delay = Math.max(0, (cooldownMap().get(accountId) ?? 0) - Date.now());
    if (delay > 0) {
      setTimeout(kick, delay);
    } else {
      kick();
    }
  };

  // cipher_key may already have fired before this registers — also kick on connected + timeout.
  api.listener.once("cipher_key", () => safeKick());
  api.listener.once("connected", () => safeKick());
  setTimeout(safeKick, 1500);
  // If WS never answers: mark first-sync only when we already ingested something
  // (preload). Otherwise clear running flag so next reconnect retries.
  setTimeout(() => {
    const st = syncMap().get(accountId);
    if (!st?.running) return;
    console.warn(
      `[zalo-desk] history sync timeout account=${accountId} inserted=${st.inserted}`,
    );
    if (st.inserted > 0 || !st.markFirstSync) {
      st.userDone = true;
      st.groupDone = true;
      maybeFinish(accountId, st);
    } else {
      st.running = false;
      syncMap().delete(accountId);
      markEmptyQueueCooldown(accountId);
      void publishCatchUpAccount(accountId).catch(() => undefined);
    }
  }, 90_000);
}

/** @deprecated Use startConnectHistoryCatchUp */
export const startFirstLoginHistorySync = startConnectHistoryCatchUp;

export function getHistoryDays(): number {
  return historyDays();
}

export function isHistorySyncRunning(accountId: string): boolean {
  return Boolean(syncMap().get(accountId)?.running);
}
