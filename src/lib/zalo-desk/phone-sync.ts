import "server-only";
import { withSyncTimeout } from "./sync-timeout";
import { SyncEventType, type API, type SyncEvent } from "zca-js";
import { prisma } from "@/lib/db";
import { publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import type { ZaloDeskAccountDto } from "@/lib/zalo-desk/realtime-events";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";
import { importPhoneBackup } from "@/lib/zalo-desk/zdb-import";

export type PhoneSyncPhase = NonNullable<ZaloDeskAccountDto["phoneSyncPhase"]>;

type Runtime = {
  api: API | null;
  ready: boolean;
  cancel: AbortController;
  autoTimer?: ReturnType<typeof setTimeout>;
  phase: PhoneSyncPhase | "idle";
  detail: string | null;
  inserted: number;
  updated?: number;
  privateKey: string;
  publicKeyBase64: string;
  pcName: string;
  confirmTimer: ReturnType<typeof setTimeout> | null;
};

declare global {
  // eslint-disable-next-line no-var
  var __zaloDeskPhoneSync: Map<string, Runtime> | undefined;
  // eslint-disable-next-line no-var
  var __zaloDeskPhoneSyncChain: Map<string, Promise<unknown>> | undefined;
}

const PC_NAME = "WeWIN";
const CONFIRM_TIMEOUT_MS = 120_000;
const DEFAULT_COOLDOWN_MIN = 30;
const DEFAULT_MAX_MB = 80;

function phoneSyncEnabled(): boolean {
  return process.env.ZALO_DESK_PHONE_SYNC !== "0";
}

function cooldownMs(): number {
  const n = Number(
    process.env.ZALO_DESK_PHONE_SYNC_COOLDOWN_MIN || DEFAULT_COOLDOWN_MIN,
  );
  if (!Number.isFinite(n) || n < 1) return DEFAULT_COOLDOWN_MIN * 60_000;
  return Math.min(Math.floor(n), 24 * 60) * 60_000;
}

function maxCryptBytes(): number {
  const n = Number(process.env.ZALO_DESK_PHONE_SYNC_MAX_MB || DEFAULT_MAX_MB);
  if (!Number.isFinite(n) || n < 8) return DEFAULT_MAX_MB * 1024 * 1024;
  return Math.min(Math.floor(n), 200) * 1024 * 1024;
}

function runtimes(): Map<string, Runtime> {
  if (!globalThis.__zaloDeskPhoneSync) {
    globalThis.__zaloDeskPhoneSync = new Map();
  }
  return globalThis.__zaloDeskPhoneSync;
}

function chains(): Map<string, Promise<unknown>> {
  if (!globalThis.__zaloDeskPhoneSyncChain) {
    globalThis.__zaloDeskPhoneSyncChain = new Map();
  }
  return globalThis.__zaloDeskPhoneSyncChain;
}

function ensure(accountId: string): Runtime {
  const map = runtimes();
  let rt = map.get(accountId);
  if (!rt) {
    rt = {
      api: null,
      ready: false,
      cancel: new AbortController(),
      phase: "idle",
      detail: null,
      inserted: 0,
      privateKey: "",
      publicKeyBase64: "",
      pcName: PC_NAME,
      confirmTimer: null,
    };
    map.set(accountId, rt);
  }
  return rt;
}

function enqueue<T>(accountId: string, job: () => Promise<T>): Promise<T> {
  const map = chains();
  const prev = map.get(accountId) ?? Promise.resolve();
  const next = prev.then(job, job);
  map.set(
    accountId,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

export function phoneSyncExtras(accountId: string): {
  phoneSyncPhase?: PhoneSyncPhase;
  phoneSyncDetail?: string | null;
  phoneSyncInserted?: number | null;
  phoneSyncUpdated?: number | null;
} {
  const rt = runtimes().get(accountId);
  if (!rt || rt.phase === "idle") return {};
  return {
    phoneSyncPhase: rt.phase,
    phoneSyncDetail: rt.detail,
    phoneSyncInserted: rt.inserted,
    phoneSyncUpdated: rt.updated ?? 0,
  };
}

async function publishPhoneState(accountId: string): Promise<void> {
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: leanAccountSelect,
  });
  if (!row) return;
  const { isHistorySyncRunning } = await import("@/lib/zalo-desk/history-sync");
  publishDeskAccountStatus({
    account: toAccountDto(row, {
      historyCatchUpRunning: isHistorySyncRunning(accountId),
      ...phoneSyncExtras(accountId),
    }),
    qrImageBase64: null,
  });
}

function clearConfirmTimer(rt: Runtime): void {
  if (!rt.confirmTimer) return;
  clearTimeout(rt.confirmTimer);
  rt.confirmTimer = null;
}

function busy(rt: Runtime): boolean {
  return (
    rt.phase === "awaiting_confirm" ||
    rt.phase === "packaging" ||
    rt.phase === "importing"
  );
}

async function withinCooldown(accountId: string): Promise<boolean> {
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: { lastPhoneSyncAt: true },
  });
  if (!row?.lastPhoneSyncAt) return false;
  return Date.now() - row.lastPhoneSyncAt.getTime() < cooldownMs();
}

export function cancelPhoneSync(accountId: string): void {
  const rt = runtimes().get(accountId);
  if (!rt) return;
  clearConfirmTimer(rt);
  clearTimeout(rt.autoTimer);
  rt.cancel.abort();
  rt.privateKey = "";
  chains().delete(accountId);
  const api = rt.api;
  const publicKey = rt.publicKeyBase64;
  if (
    api &&
    publicKey &&
    (rt.phase === "awaiting_confirm" || rt.phase === "packaging")
  ) {
    void api
      .cancelPullMobile({ public_key: publicKey, pc_name: rt.pcName || PC_NAME })
      .catch(() => undefined);
  }
  runtimes().delete(accountId);
}

function armTransferTimeout(accountId: string, rt: Runtime): void {
  clearConfirmTimer(rt);
  const phase = rt.phase;
  const key = rt.publicKeyBase64;
  rt.confirmTimer = setTimeout(() => {
    void enqueue(accountId, async () => {
      if (rt.cancel.signal.aborted || rt.phase !== phase || rt.publicKeyBase64 !== key) return;
      rt.phase = "error";
      rt.detail = "Hết thời gian chờ. Mở Zalo trên điện thoại và bấm Đồng bộ lại.";
      rt.privateKey = "";
      void rt.api?.cancelPullMobile({ public_key: key, pc_name: rt.pcName }).catch(() => undefined);
      await publishPhoneState(accountId);
    }).catch(() => undefined);
  }, phase === "packaging" ? 180_000 : CONFIRM_TIMEOUT_MS);
}

async function beginPull(
  accountId: string,
  opts: { tempKey?: string; force?: boolean },
): Promise<{ started: boolean; skipped?: boolean; reason?: string }> {
  if (!phoneSyncEnabled()) {
    return { started: false, skipped: true, reason: "disabled" };
  }
  const rt = ensure(accountId);
  if (!rt.api || !rt.ready) return { started: false, reason: "not_connected" };
  const replaceConfirm =
    Boolean(opts.tempKey) &&
    rt.phase === "awaiting_confirm";
  if (busy(rt) && !replaceConfirm) {
    return { started: false, reason: "in_flight" };
  }
  if (!opts.tempKey && !opts.force && (await withinCooldown(accountId))) {
    return { started: false, skipped: true, reason: "cooldown" };
  }

  if (rt.cancel.signal.aborted || !rt.ready) return { started: false, reason: "not_connected" };
  clearTimeout(rt.autoTimer);
  clearConfirmTimer(rt);
  if (replaceConfirm && rt.publicKeyBase64) {
    void rt.api.cancelPullMobile({
      public_key: rt.publicKeyBase64, pc_name: rt.pcName,
    }).catch(() => undefined);
  }

  let session;
  try {
    session = await withSyncTimeout(rt.api.requestSyncFromPhone({
      pcName: PC_NAME,
      tempKey: opts.tempKey || "",
    }), 12_000);
  } catch {
    if (rt.cancel.signal.aborted) return { started: false, reason: "not_connected" };
    rt.phase = "error";
    rt.detail = "Không gửi được yêu cầu đồng bộ. Kiểm tra kết nối Zalo rồi thử lại.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return { started: false, reason: "request_failed" };
  }
  if (rt.cancel.signal.aborted) return { started: false, reason: "not_connected" };
  rt.privateKey = session.privateKey;
  rt.publicKeyBase64 = session.publicKeyBase64;
  rt.pcName = session.pcName || PC_NAME;
  rt.inserted = 0;
  rt.updated = 0;
  if (opts.tempKey) {
    rt.phase = "packaging";
    rt.detail = "Điện thoại đang gửi tin nhắn cũ…";
    clearConfirmTimer(rt);
  } else {
    rt.phase = "awaiting_confirm";
    rt.detail =
      "Mở Zalo trên điện thoại và bấm xác nhận đồng bộ tin nhắn (WeWIN).";
  }
  armTransferTimeout(accountId, rt);
  console.info(
    `[zalo-desk] phone sync requested account=${accountId} tempKey=${Boolean(opts.tempKey)}`,
  );
  await publishPhoneState(accountId);
  return { started: true };
}

async function markFinished(
  accountId: string,
  inserted: number,
): Promise<void> {
  await prisma.zaloDeskAccount.update({
    where: { id: accountId },
    data: {
      lastPhoneSyncAt: new Date(),
      lastPhoneSyncInserted: inserted,
    },
  });
}

async function importFromEvent(
  accountId: string,
  event: Extract<SyncEvent, { type: SyncEventType.SYNCMSG_INFO }>,
): Promise<void> {
  const rt = ensure(accountId);
  const api = rt.api;
  clearConfirmTimer(rt);
  if (!api || !rt.privateKey) {
    rt.phase = "error";
    rt.detail = "Thiếu khóa giải mã. Bấm Đồng bộ lại.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }

  let downloadUrl: URL;
  try {
    downloadUrl = new URL(event.data.url);
  } catch {
    rt.phase = "error";
    rt.detail = "Zalo trả về đường dẫn sao lưu không hợp lệ.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }
  if (downloadUrl.protocol !== "https:") {
    rt.phase = "error";
    rt.detail = "Zalo trả về đường dẫn sao lưu không hợp lệ.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }

  const fileSize = Number(event.data.file_size) || 0;
  if (fileSize > maxCryptBytes()) {
    rt.phase = "error";
    rt.detail = "Bản sao lưu trên điện thoại lớn hơn giới hạn Desk cho phép.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }

  rt.phase = "importing";
  rt.detail = "Đang tải tin nhắn cũ từ điện thoại…";
  const signal = rt.cancel.signal;
  const importController = new AbortController();
  try {
    await publishPhoneState(accountId);
    if (signal.aborted) return;
    const dl = await withSyncTimeout(api.getSyncData({
      url: event.data.url,
      encrypted_key: event.data.encrypted_key,
      file_name: "backup.db.crypt",
      file_size: event.data.file_size,
      checksum_code: event.data.checksum_code,
      from_seq_id: event.data.from_seq_id,
      is_full_transfer: event.data.is_full_transfer,
      returnStream: true,
    }), 20_000);
    if (!dl.success || !dl.stream?.stream) throw new Error("DOWNLOAD_FAILED");
    const reader = dl.stream.stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const deadline = Date.now() + 90_000;
    try {
      while (!signal.aborted) {
        const { done, value } = await withSyncTimeout(reader.read(), Math.max(1, deadline - Date.now()));
        if (done) break;
        total += value.byteLength;
        if (total > maxCryptBytes()) throw new Error("PHONE_SYNC_TOO_LARGE");
        chunks.push(value);
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
    if (signal.aborted) return;
    const cryptBytes = Buffer.concat(chunks, total);
    const privateKey = rt.privateKey;
    const importSignal = AbortSignal.any([signal, importController.signal]);
    const { inserted, updated } = await withSyncTimeout(importPhoneBackup({
      api,
      accountId,
      cryptBytes,
      signal: importSignal,
      privateKey,
      encryptedKey: event.data.encrypted_key,
      maxPlainBytes: maxCryptBytes() * 4,
      onProgress: (detail) => {
        const current = runtimes().get(accountId);
        if (current !== rt || importSignal.aborted) return;
        current.detail = detail;
        void publishPhoneState(accountId).catch(() => undefined);
      },
    }), 300_000);
    if (signal.aborted) return;
    rt.inserted = inserted;
    rt.updated = updated;
    rt.phase = "done";
    rt.detail =
      updated > 0
        ? `Đã thêm ${inserted} tin và cập nhật ${updated} tin từ điện thoại.`
        : inserted > 0
          ? `Đã đồng bộ ${inserted} tin nhắn cũ từ điện thoại.`
          : "Đã nhận gói sao lưu từ điện thoại. Desk nhập được 0 tin nhắn.";
    rt.privateKey = "";
    await markFinished(accountId, inserted);
    await publishPhoneState(accountId);
  } catch (err) {
    if (signal.aborted) return;
    importController.abort();
    const message = err instanceof Error ? err.message : String(err);
    const reason = ["PHONE_SYNC_TOO_LARGE", "SYNC_TIMEOUT", "NO_READABLE_THREADS", "DOWNLOAD_FAILED"]
      .includes(message) ? message : "IMPORT_FAILED";
    console.warn("[zalo-desk] phone sync import failed", accountId, reason);
    rt.phase = "error";
    rt.detail = ({
      PHONE_SYNC_TOO_LARGE: "Bản sao lưu quá lớn so với giới hạn Desk.",
      SYNC_TIMEOUT: "Đã hết thời gian tải hoặc nhập tin nhắn. Vui lòng đồng bộ lại.",
      NO_READABLE_THREADS: "Không đọc được hội thoại trong bản sao lưu. Vui lòng đồng bộ lại.",
      DOWNLOAD_FAILED: "Không tải được bản sao lưu từ Zalo. Vui lòng đồng bộ lại.",
    } as Record<string, string>)[reason] ?? "Không nhập được tin từ điện thoại. Vui lòng đồng bộ lại.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
  }
}

async function onSyncEvent(accountId: string, event: SyncEvent): Promise<void> {
  if (!phoneSyncEnabled()) return;
  const rt = ensure(accountId);
  if (event.type === SyncEventType.TRANSFER_AFTER_LOGIN) {
    const tempKey = String(event.data.temp_key || "").trim();
    if (!tempKey) return;
    if (rt.phase === "importing" || rt.phase === "packaging") return;
    await beginPull(accountId, { tempKey });
    return;
  }
  if (event.type === SyncEventType.UNKNOWN || !rt.privateKey || !busy(rt)) return;
  if (event.data.public_key && event.data.public_key !== rt.publicKeyBase64) return;
  if (event.type === SyncEventType.USER_CONFIRM) {
    clearConfirmTimer(rt);
    if (Number(event.data.user_action) === 1) {
      rt.phase = "packaging";
      rt.detail = "Điện thoại đang đóng gói tin nhắn…";
      armTransferTimeout(accountId, rt);
      await publishPhoneState(accountId);
      return;
    }
    rt.phase = "declined";
    rt.detail = "Điện thoại đã từ chối đồng bộ tin nhắn.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }
  if (event.type === SyncEventType.TRANSFER_ERROR) {
    clearConfirmTimer(rt);
    const msg = String(event.data.error_msg || "").trim();
    rt.phase = "error";
    rt.detail = msg
      ? `Zalo báo lỗi: ${msg.slice(0, 160)}`
      : "Zalo báo lỗi khi đồng bộ từ điện thoại.";
    rt.privateKey = "";
    console.warn(
      "[zalo-desk] phone sync transfer_error",
      accountId,
      event.data.error_code,
      event.data.error_msg,
    );
    await publishPhoneState(accountId);
    return;
  }
  if (event.type === SyncEventType.SYNCMSG_INFO) {
    await importFromEvent(accountId, event);
  }
}

/** Give Zalo's QR opt-in event priority. Only a fresh QR login may prompt automatically. */
export function attachPhoneSyncListener(accountId: string, api: API, qrLogin: boolean): void {
  const rt = ensure(accountId);
  rt.api = api;
  api.listener.on("disconnected", () => {
    rt.ready = false;
    clearTimeout(rt.autoTimer);
  });
  api.listener.on("cipher_key", () => {
    if (rt.cancel.signal.aborted || rt.ready) return;
    rt.ready = true;
    if (!qrLogin || !phoneSyncEnabled() || rt.phase !== "idle") return;
    rt.autoTimer = setTimeout(() => {
      if (rt.cancel.signal.aborted || !rt.ready || rt.phase !== "idle") return;
      qrLogin = false;
      void requestPhoneMessageSync(accountId, api).catch(() => {
        console.warn("[zalo-desk] automatic phone sync failed", accountId);
      });
    }, 4000);
  });
  api.listener.on("sync_event", (event: SyncEvent) => {
    if (rt.cancel.signal.aborted || !rt.ready) return;
    if (event.type === SyncEventType.TRANSFER_AFTER_LOGIN && event.data.temp_key) {
      clearTimeout(rt.autoTimer);
      qrLogin = false;
    }
    void enqueue(accountId, async () => {
      if (!rt.cancel.signal.aborted) await onSyncEvent(accountId, event);
    }).catch(() => {
      console.warn("[zalo-desk] phone sync event failed", accountId);
    });
  });
}

export async function requestPhoneMessageSync(
  accountId: string,
  api: API,
  opts?: { force?: boolean },
): Promise<{ started: boolean; skipped?: boolean; reason?: string }> {
  const rt = runtimes().get(accountId);
  if (!rt?.ready || rt.api !== api) return { started: false, reason: "not_connected" };
  if (busy(rt)) return { started: false, reason: "in_flight" };
  return enqueue(accountId, async () => {
    if (rt.cancel.signal.aborted) return { started: false, reason: "not_connected" };
    return beginPull(accountId, { force: Boolean(opts?.force) });
  });
}
