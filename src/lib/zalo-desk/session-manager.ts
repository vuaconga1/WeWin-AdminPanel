import { syncDeskAliases } from "@/lib/zalo-desk/alias-sync";
import "server-only";
import { invalidateDirectory } from "./friend-service";
import { publishDeskFriendChange } from "./realtime";
import "@/lib/zalo-desk/ws-env";
import { ZaloDeskAccountStatus, ZaloDeskThreadType } from "@prisma/client";
import { LoginQRCallbackEventType, ThreadType, type API } from "zca-js";
import { notifyDeskTabs } from "@/lib/sidebar-notices-realtime";
import { prisma } from "@/lib/db";
import {
  decryptSessionPayload,
  encryptSessionPayload,
  type ZaloDeskSessionPayload,
} from "@/lib/zalo-desk/crypto";
import {
  cancelHistorySync,
  isHistorySyncRunning,
  startConnectHistoryCatchUp,
} from "@/lib/zalo-desk/history-sync";
import {
  attachPhoneSyncListener,
  cancelPhoneSync,
  phoneSyncExtras,
} from "@/lib/zalo-desk/phone-sync";
import { enrichParsedLink } from "@/lib/zalo-desk/link-preview";
import { parseDeskInbound } from "@/lib/zalo-desk/media-parse";
import { rememberReactionIds } from "@/lib/zalo-desk/reaction-ids";
import {
  applyDeskDelivered,
  applyDeskReaction,
  applyDeskSeen,
  applyDeskTyping,
  applyDeskUndo,
  sendDeskDelivered,
} from "@/lib/zalo-desk/message-sync";
import { enrichDeskConversationProfile } from "@/lib/zalo-desk/profile";
import { publishDeskPollChange, publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import {
  leanAccountSelect,
  purgeAccountDeskData,
  toAccountDto,
  upsertInboundMessage,
} from "@/lib/zalo-desk/store";
import { DESK_SESSION_EXPIRED, isDeskSessionExpired } from "./session-error";
import { createDeskZalo } from "@/lib/zalo-desk/zalo-factory";
import { withSyncTimeout } from "./sync-timeout";

type LiveState = {
  api: API | null;
  restoring?: Promise<boolean>;
  qrImageBase64: string | null;
  status: ZaloDeskAccountStatus;
  error: string | null;
  /** Bumps on each startQrLogin so stale timeouts/promises cannot clobber newer attempts. */
  attempt: number;
  /** Abort in-flight zca-js QR wait (from LoginQR actions.abort). */
  abortQr: (() => void) | null;
};

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskLive: Map<string, LiveState> | undefined;
  // eslint-disable-next-line no-var
  var __zaloDeskRestoreStarted: boolean | undefined;
}

function liveMap(): Map<string, LiveState> {
  if (!globalThis.__zaloDeskLive) globalThis.__zaloDeskLive = new Map();
  return globalThis.__zaloDeskLive;
}

function getLive(accountId: string): LiveState {
  const map = liveMap();
  let s = map.get(accountId);
  if (!s) {
    s = {
      api: null,
      qrImageBase64: null,
      status: ZaloDeskAccountStatus.DISCONNECTED,
      error: null,
      attempt: 0,
      abortQr: null,
    };
    map.set(accountId, s);
  }
  return s;
}

async function persistAccountStatus(
  accountId: string,
  patch: {
    status: ZaloDeskAccountStatus;
    lastError?: string | null;
    displayName?: string | null;
    zaloOwnId?: string | null;
    avatarUrl?: string | null;
    sessionCipher?: string | null;
  },
): Promise<void> {
  const row = await prisma.zaloDeskAccount.update({
    where: { id: accountId },
    data: {
      status: patch.status,
      lastError: patch.lastError === undefined ? undefined : patch.lastError,
      displayName: patch.displayName === undefined ? undefined : patch.displayName,
      zaloOwnId: patch.zaloOwnId === undefined ? undefined : patch.zaloOwnId,
      avatarUrl: patch.avatarUrl === undefined ? undefined : patch.avatarUrl,
      sessionCipher:
        patch.sessionCipher === undefined ? undefined : patch.sessionCipher,
    },
    select: leanAccountSelect,
  });
  const live = getLive(accountId);
  live.status = row.status;
  live.error = row.lastError;
  publishDeskAccountStatus({
    account: toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(accountId),
      ...phoneSyncExtras(accountId),
    }),
    qrImageBase64: live.qrImageBase64,
  });
}

function extractSession(api: API): ZaloDeskSessionPayload | null {
  try {
    const ctx = api.getContext();
    const cookieJar = api.getCookie();
    const cookies = (cookieJar.toJSON() as { cookies: unknown[] }).cookies;
    return { imei: ctx.imei, userAgent: ctx.userAgent, cookies };
  } catch {
    return null;
  }
}

function wireListener(api: API, accountId: string, qrLogin: boolean): void {
  // Prevent stacked handlers when attachApi runs again on the same API object.
  try {
    api.listener.removeAllListeners("message");
    api.listener.removeAllListeners("reaction");
    api.listener.removeAllListeners("undo");
    api.listener.removeAllListeners("typing");
    api.listener.removeAllListeners("seen_messages");
    api.listener.removeAllListeners("delivered_messages");
    api.listener.removeAllListeners("old_reactions");
    api.listener.removeAllListeners("control_sync_event");
    api.listener.removeAllListeners("poll_event");
    api.listener.removeAllListeners("friend_event");
    api.listener.removeAllListeners("closed");
    api.listener.removeAllListeners("disconnected");
    api.listener.removeAllListeners("reconnecting");
    api.listener.removeAllListeners("sync_event");
    api.listener.removeAllListeners("cipher_key");
    api.listener.removeAllListeners("error");
  } catch {
    /* EventEmitter may omit removeAllListeners in typed stubs */
  }

  api.listener.on("friend_event", () => {
    if (getLive(accountId).api !== api) return;
    invalidateDirectory(api);
    publishDeskFriendChange(accountId);
  });

  api.listener.on("control_sync_event", event => {
    if (event.act_type === "alias" && getLive(accountId).api === api) {
      void syncDeskAliases(accountId, api, true);
    }
  });

  api.listener.on("reaction", (reaction) => {
    if (getLive(accountId).api !== api) return;
    void rememberReactionIds(accountId, reaction).catch(() => {
      console.warn("[zalo-desk] reaction ID sync failed", accountId);
    });
    void applyDeskReaction(accountId, reaction).catch(() => {
      console.warn("[zalo-desk] reaction sync failed", accountId);
    });
  });

  api.listener.on("old_reactions", (reactions) => {
    if (getLive(accountId).api !== api) return;
    for (const reaction of reactions) {
      void applyDeskReaction(accountId, reaction).catch(() => undefined);
    }
  });

  api.listener.on("undo", (undo) => {
    if (getLive(accountId).api !== api) return;
    void applyDeskUndo(accountId, undo).catch(() => {
      console.warn("[zalo-desk] undo sync failed", accountId);
    });
  });

  api.listener.on("typing", (typing) => {
    if (getLive(accountId).api !== api) return;
    void applyDeskTyping(accountId, typing).catch(() => undefined);
  });

  api.listener.on("seen_messages", (messages) => {
    if (getLive(accountId).api !== api) return;
    for (const seen of messages) {
      void applyDeskSeen(accountId, seen).catch(() => undefined);
    }
  });

  api.listener.on("delivered_messages", (messages) => {
    if (getLive(accountId).api !== api) return;
    for (const delivered of messages) {
      void applyDeskDelivered(accountId, delivered).catch(() => undefined);
    }
  });

  // Only signal a refresh. Never relay raw poll events or voter lists to browsers.
  api.listener.on("poll_event", () => {
    if (getLive(accountId).api === api) {
      publishDeskPollChange(accountId);
    }
  });

  // EventEmitter throws on an unhandled WS error, before retryOnClose can run.
  api.listener.on("error", () => {
    if (getLive(accountId).api === api) console.warn("[zalo-desk] socket error", accountId);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  api.listener.on("message", async (message: any) => {
    if (getLive(accountId).api !== api) return;
    try {
      const isGroup = message.type === ThreadType.Group;
      const data = message.data ?? {};
      const ownId = api.getOwnId() ?? "";
      const senderId = String(data.uidFrom ?? data.senderId ?? "");
      const fromId = senderId || ownId;
      const fromName: string = String(data.dName ?? data.displayName ?? fromId);
      const threadId: string = String(message.threadId ?? "");
      if (!threadId) return;

      const parsed = await enrichParsedLink(api, parseDeskInbound(data));
      const isSelf = Boolean(message.isSelf) || (senderId !== "" && senderId === ownId);

      // Prefer official sticker asset URLs when connected API can resolve them.
      if (
        parsed.mediaType === "sticker" &&
        parsed.stickerId &&
        (!parsed.mediaUrl || parsed.mediaUrl.includes("emoticon/sticker"))
      ) {
        try {
          const details = await api.getStickersDetail(parsed.stickerId);
          const detail = details?.[0];
          const better =
            (detail?.stickerWebpUrl || detail?.stickerUrl || "").trim() || null;
          if (better) parsed.mediaUrl = better;
        } catch {
          /* keep CDN fallback */
        }
      }

      // DM title must be the peer — never overwrite with own display name on OUT.
      // Group title must be groupName only — never sender dName (that broke list labels).
      let title: string;
      if (isGroup) {
        const groupName = String(data.groupName ?? "").trim();
        title = groupName || threadId;
      } else if (isSelf) {
        title = threadId;
      } else {
        title = fromName || threadId;
      }

      if (getLive(accountId).api !== api) return;
      const result = await upsertInboundMessage({
        accountId,
        threadId,
        threadType: isGroup ? ZaloDeskThreadType.GROUP : ZaloDeskThreadType.USER,
        title,
        fromId,
        fromName,
        body: parsed.body,
        mediaUrl: parsed.mediaUrl,
        mediaType: parsed.mediaType,
        thumbUrl: parsed.thumbUrl,
        meta: parsed.meta,
        zaloMsgId: data.msgId ? String(data.msgId) : undefined,
        cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
        sentAt: new Date(Number(data.ts ?? Date.now())),
        isSelf,
      });

      if (!isSelf && result === "inserted") {
        void notifyDeskTabs(accountId);
        void sendDeskDelivered(api, {
          threadId,
          threadType: isGroup ? "GROUP" : "USER",
        }, {
          zaloMsgId: data.msgId ? String(data.msgId) : undefined,
          cliMsgId: data.cliMsgId ? String(data.cliMsgId) : undefined,
          fromId,
          sentAt: new Date(Number(data.ts ?? Date.now())),
        });
      }

      // Soft avatar enrich after first live message (fire-and-forget).
      void prisma.zaloDeskConversation
        .findUnique({
          where: {
            accountId_threadId: { accountId, threadId },
          },
          select: { id: true, avatarUrl: true },
        })
        .then((row) => {
          if (row && !row.avatarUrl) {
            return enrichDeskConversationProfile(api, row.id);
          }
        })
        .catch(() => undefined);
    } catch (err) {
      console.error("[zalo-desk] message ingest error", accountId, err);
    }
  });

  api.listener.on("reconnecting", (code: number) => {
    console.warn(
      `[zalo-desk] listener reconnecting account=${accountId} code=${code}`,
    );
  });

  api.listener.on("disconnected", (code: number, reason: string) => {
    if (getLive(accountId).api !== api) return;
    cancelHistorySync(accountId);
    console.warn(
      `[zalo-desk] listener disconnected account=${accountId} code=${code} reason=${reason || "-"}`,
    );
  });

  attachPhoneSyncListener(accountId, api, qrLogin);
  api.listener.on("cipher_key", () => {
    if (getLive(accountId).api !== api) return;
    void startConnectHistoryCatchUp(accountId, api).catch(() => {
      console.warn("[zalo-desk] history catch-up failed", accountId);
    });
    try {
      api.listener.requestOldReactions(ThreadType.User);
      api.listener.requestOldReactions(ThreadType.Group);
    } catch {
      /* old reactions are optional */
    }
  });

  api.listener.on("closed", (code: number, reason: string) => {
    const live = getLive(accountId);
    if (live.api !== api) return;
    const message = `WS closed (${code})${reason ? `: ${reason}` : ""} — tin trên ĐT có thể chưa vào Desk đến khi nick kết nối lại`;
    console.error(`[zalo-desk] listener closed account=${accountId}`, message);
    live.api = null;
    live.status = ZaloDeskAccountStatus.DISCONNECTED;
    live.error = message;
    cancelHistorySync(accountId);
    cancelPhoneSync(accountId);
    void persistAccountStatus(accountId, {
      status: ZaloDeskAccountStatus.DISCONNECTED,
      lastError: message.slice(0, 500),
    }).catch(() => undefined);
  });
}

async function attachApi(accountId: string, api: API, qrLogin: boolean): Promise<void> {
  const live = getLive(accountId);
  const attempt = live.attempt;
  cancelHistorySync(accountId);
  cancelPhoneSync(accountId);
  const previous = live.api;
  live.api = null;
  if (previous) {
    try {
      previous.listener.stop();
    } catch {
      /* ignore */
    }
  }
  const prev = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: { zaloOwnId: true },
  });

  const session = extractSession(api);
  const cipher = session ? encryptSessionPayload(session) : undefined;
  let displayName: string | null = null;
  let zaloOwnId: string | null = null;
  let avatarUrl: string | null = null;
  try {
    zaloOwnId = api.getOwnId() ?? null;
    displayName = zaloOwnId;
  } catch {
    /* ignore */
  }
  try {
    const info = await withSyncTimeout(api.fetchAccountInfo(), 8000);
    const profile = info?.profile;
    if (profile) {
      displayName =
        String(profile.displayName || profile.zaloName || "").trim() ||
        displayName;
      avatarUrl = String(profile.avatar || "").trim() || null;
      if (!zaloOwnId && profile.userId) {
        zaloOwnId = String(profile.userId);
      }
    }
  } catch {
    /* profile enrich is best-effort */
  }

  if (live.attempt !== attempt) return;
  // Same Desk slot reused with a different Zalo identity must not keep old threads.
  const identityChanged =
    Boolean(prev?.zaloOwnId) &&
    Boolean(zaloOwnId) &&
    prev!.zaloOwnId !== zaloOwnId;
  if (identityChanged) {
    cancelHistorySync(accountId);
    cancelPhoneSync(accountId);
    const wiped = await purgeAccountDeskData(accountId);
    console.info(
      `[zalo-desk] purged desk data on identity change account=${accountId} prev=${prev?.zaloOwnId} next=${zaloOwnId} conversations=${wiped}`,
    );
  }

  if (live.attempt !== attempt) return;
  live.qrImageBase64 = null;
  wireListener(api, accountId, qrLogin);

  await persistAccountStatus(accountId, {
    status: ZaloDeskAccountStatus.CONNECTED,
    lastError: null,
    displayName,
    zaloOwnId,
    avatarUrl,
    sessionCipher: cipher ?? null,
  });

  if (live.attempt !== attempt) return;
  live.api = api;
  api.listener.start({ retryOnClose: true });
}

export function getQrImage(accountId: string): string | null {
  return getLive(accountId).qrImageBase64;
}

export function hasRejectedSession(accountId: string): boolean {
  return getLive(accountId).error === DESK_SESSION_EXPIRED;
}

export function getLiveApi(accountId: string): API | null {
  return getLive(accountId).api;
}

async function publishQrSnapshot(accountId: string, live: LiveState): Promise<void> {
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: leanAccountSelect,
  });
  if (!row) return;
  publishDeskAccountStatus({
    account: toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(accountId),
      ...phoneSyncExtras(accountId),
    }),
    qrImageBase64: live.qrImageBase64,
  });
}

function normalizeQrBase64(image: string): string {
  const raw = String(image || "");
  return raw.includes("base64,")
    ? raw.slice(raw.indexOf("base64,") + 7)
    : raw;
}

/**
 * Start (or restart) QR login without blocking the HTTP request on scan wait.
 * Returns as soon as the QR image is generated (or generation fails).
 */
const qrFlights = new Map<string, Promise<{ qrImageBase64: string | null }>>();

export function startQrLogin(
  accountId: string,
  options?: { reuse?: boolean },
): Promise<{ qrImageBase64: string | null }> {
  const inFlight = qrFlights.get(accountId);
  if (inFlight) return inFlight;
  const current = getLive(accountId);
  if (options?.reuse && current.status === ZaloDeskAccountStatus.PENDING_QR && current.qrImageBase64) {
    return Promise.resolve({ qrImageBase64: current.qrImageBase64 });
  }
  const task = generateDeskQr(accountId).finally(() => {
    if (qrFlights.get(accountId) === task) qrFlights.delete(accountId);
  });
  qrFlights.set(accountId, task);
  return task;
}

async function generateDeskQr(
  accountId: string,
): Promise<{ qrImageBase64: string | null }> {
  const live = getLive(accountId);
  if (live.status === ZaloDeskAccountStatus.CONNECTED && live.api) {
    return { qrImageBase64: null };
  }

  // Abort previous QR polling session (prevents hang / "Cannot get scan result").
  try {
    live.abortQr?.();
  } catch {
    /* ignore */
  }
  live.abortQr = null;

  if (live.api) {
    try {
      live.api.listener.stop();
    } catch {
      /* ignore */
    }
    live.api = null;
  }

  const attempt = ++live.attempt;
  live.status = ZaloDeskAccountStatus.PENDING_QR;
  live.error = null;
  live.qrImageBase64 = null;
  // Drop stored session so restore cannot resurrect the previous nick mid-QR.
  await persistAccountStatus(accountId, {
    status: ZaloDeskAccountStatus.PENDING_QR,
    lastError: null,
    sessionCipher: null,
  });

  const zalo = createDeskZalo({ logging: true });

  const genTimeoutMs = Number(process.env.ZALO_DESK_QR_GEN_TIMEOUT_MS || "20000");
  const waitMs =
    Number.isFinite(genTimeoutMs) && genTimeoutMs > 0 ? genTimeoutMs : 20_000;

  return await new Promise<{ qrImageBase64: string | null }>((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(genTimer);
      fn();
    };

    const genTimer = setTimeout(() => {
      if (live.attempt !== attempt) return;
      try {
        live.abortQr?.();
      } catch {
        /* ignore */
      }
      settle(() => {
        const message =
          "Không tạo được QR kịp — kiểm tra mạng id.zalo.me rồi bấm QR đăng nhập lại";
        live.status = ZaloDeskAccountStatus.ERROR;
        live.error = message;
        live.qrImageBase64 = null;
        void persistAccountStatus(accountId, {
          status: ZaloDeskAccountStatus.ERROR,
          lastError: message,
        }).catch(() => undefined);
        reject(new Error(message));
      });
    }, waitMs);

    const loginPromise = zalo
      .loginQR({}, (event) => {
        if (live.attempt !== attempt) return;

        // Capture abort as soon as zca-js exposes it (generated / expired / declined).
        const actions = (
          event as { actions?: { abort?: () => void; retry?: () => void } }
        ).actions;
        if (actions?.abort) {
          live.abortQr = () => {
            try {
              actions.abort?.();
            } catch {
              /* ignore */
            }
          };
        }

        if (event.type === LoginQRCallbackEventType.QRCodeGenerated) {
          live.qrImageBase64 = normalizeQrBase64(event.data.image);
          void publishQrSnapshot(accountId, live).catch(() => undefined);
          settle(() => resolve({ qrImageBase64: live.qrImageBase64 }));
          return;
        }

        if (event.type === LoginQRCallbackEventType.QRCodeExpired) {
          live.qrImageBase64 = null;
          live.error = "QR hết hạn — bấm QR đăng nhập để lấy mã mới";
          void persistAccountStatus(accountId, {
            status: ZaloDeskAccountStatus.ERROR,
            lastError: live.error,
          }).catch(() => undefined);
          return;
        }

        if (event.type === LoginQRCallbackEventType.QRCodeDeclined) {
          live.qrImageBase64 = null;
          live.error = "Bạn đã từ chối đăng nhập trên điện thoại";
          void persistAccountStatus(accountId, {
            status: ZaloDeskAccountStatus.ERROR,
            lastError: live.error,
          }).catch(() => undefined);
        }
      })
      .then(async (api) => {
        if (live.attempt !== attempt) return;
        await attachApi(accountId, api, true);
      })
      .catch(async (err: unknown) => {
        if (live.attempt !== attempt) return;
        // Abort from a newer attempt — ignore.
        const name = err instanceof Error ? err.name : "";
        const message = err instanceof Error ? err.message : "QR login failed";
        if (/abort/i.test(name) || /abort/i.test(message)) return;
        console.error("[zalo-desk] QR login failed", accountId, message);
        // Only mark ERROR if we never delivered a QR (still pending) or scan failed after.
        if (!live.qrImageBase64 || live.status === ZaloDeskAccountStatus.PENDING_QR) {
          live.status = ZaloDeskAccountStatus.ERROR;
          live.error = message;
          live.qrImageBase64 = null;
          await persistAccountStatus(accountId, {
            status: ZaloDeskAccountStatus.ERROR,
            lastError: message,
          });
        }
      });

    // Keep reference so GC doesn't drop the promise chain oddly.
    void loginPromise;
  });
}

/** Only the rejected API instance may retire its session. A newer QR login wins. */
export async function retireRejectedSession(accountId: string, api: API, error: unknown) {
  if (!isDeskSessionExpired(error)) return false;
  const live = getLive(accountId);
  if (live.api !== api) return true;
  live.api = null;
  live.status = ZaloDeskAccountStatus.ERROR;
  live.error = DESK_SESSION_EXPIRED;
  live.attempt++;
  cancelHistorySync(accountId);
  cancelPhoneSync(accountId);
  try {
    api.listener.stop();
  } catch {
    // The socket may already be closed.
  }
  await persistAccountStatus(accountId, {
    status: ZaloDeskAccountStatus.ERROR,
    lastError: DESK_SESSION_EXPIRED,
  });
  return true;
}

export async function restoreAccount(accountId: string): Promise<boolean> {
  const live = getLive(accountId);
  if (live.api && live.status === ZaloDeskAccountStatus.CONNECTED) return true;

  if (live.status === ZaloDeskAccountStatus.PENDING_QR || live.error === DESK_SESSION_EXPIRED) return false;
  if (live.restoring) return live.restoring;
  live.restoring = restoreStoredAccount(accountId, live, live.attempt).finally(() => {
    live.restoring = undefined;
  });
  return live.restoring;
}

async function restoreStoredAccount(accountId: string, live: LiveState, attempt: number) {
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: { sessionCipher: true, lastError: true, status: true },
  });
  if (!row?.sessionCipher || row.lastError === DESK_SESSION_EXPIRED ||
      row.status === ZaloDeskAccountStatus.PENDING_QR || live.attempt !== attempt) return false;

  try {
    const data = decryptSessionPayload(row.sessionCipher);
    const zalo = createDeskZalo({ logging: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = await zalo.login({
      cookie: data.cookies as any,
      imei: data.imei,
      userAgent: data.userAgent,
    });
    if (live.attempt !== attempt) return false;
    await attachApi(accountId, api, false);
    return true;
  } catch (err) {
    if (live.attempt !== attempt) return false;
    const expired = isDeskSessionExpired(err);
    const message = err instanceof Error ? err.message : "Restore failed";
    await persistAccountStatus(accountId, {
      status: expired ? ZaloDeskAccountStatus.ERROR : ZaloDeskAccountStatus.DISCONNECTED,
      lastError: expired ? DESK_SESSION_EXPIRED : message,
    });
    return false;
  }
}

export async function disconnectAccount(
  accountId: string,
  clearSession: boolean,
): Promise<void> {
  const live = getLive(accountId);
  if (live.api) {
    try {
      live.api.listener.stop();
    } catch {
      /* ignore */
    }
  }
  try {
    live.abortQr?.();
  } catch {
    /* ignore */
  }
  live.abortQr = null;
  live.attempt += 1;
  live.api = null;
  live.qrImageBase64 = null;
  live.status = ZaloDeskAccountStatus.DISCONNECTED;
  live.error = null;
  cancelHistorySync(accountId);
  cancelPhoneSync(accountId);
  // Keep zaloOwnId + stored threads: same nick reconnecting must keep history.
  // Identity change in attachApi is what purges a reused slot.
  await persistAccountStatus(accountId, {
    status: ZaloDeskAccountStatus.DISCONNECTED,
    lastError: null,
    sessionCipher: clearSession ? null : undefined,
  });
}

/** Best-effort restore of CONNECTED accounts that still have a cipher. */
export async function restoreAllConnectedAccounts(): Promise<void> {
  // Only CONNECTED — DISCONNECTED with leftover cipher used to login every
  // nick on first /accounts hit and freeze the whole admin panel for 30s+.
  const rows = await prisma.zaloDeskAccount.findMany({
    where: {
      sessionCipher: { not: null },
      status: ZaloDeskAccountStatus.CONNECTED,
    },
    select: { id: true },
    take: 50,
  });
  for (const row of rows) {
    try {
      await restoreAccount(row.id);
    } catch (err) {
      console.error("[zalo-desk] restore failed", row.id, err);
    }
    // Give HTTP handlers breathing room between zca-js logins.
    await new Promise<void>((resolve) => setTimeout(resolve, 750));
  }
}

/**
 * Kick session restore once per process. Delayed so the accounts list and
 * soft-nav RSC can finish before zca-js login floods the event loop.
 */
export function ensureRestoreStarted(): void {
  if (globalThis.__zaloDeskRestoreStarted) return;
  globalThis.__zaloDeskRestoreStarted = true;
  setTimeout(() => {
    void restoreAllConnectedAccounts().catch((err) => {
      console.error("[zalo-desk] restoreAll failed", err);
    });
  }, 3_000);
}
