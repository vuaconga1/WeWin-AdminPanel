import { syncDeskAliases } from "@/lib/zalo-desk/alias-sync";
import "server-only";
import { withSyncTimeout } from "./sync-timeout";
import { SyncEventType, type API, type SyncEvent } from "zca-js";
import { prisma } from "@/lib/db";
import { publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import type { ZaloDeskAccountDto } from "@/lib/zalo-desk/realtime-events";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";
import { importPhoneBackup, newCheckpoint, type ImportCheckpoint } from "@/lib/zalo-desk/zdb-import";

export type PhoneSyncPhase = NonNullable<ZaloDeskAccountDto["phoneSyncPhase"]>;

type Backup = {
  cryptBytes: Buffer;
  encryptedKey: string;
  privateKey: string;
  fromSeqId: number;
  checkpoint: ImportCheckpoint;
};

type Runtime = {
  requestedAt?: number;
  retry?: { backup: Backup; timer: ReturnType<typeof setTimeout> };
  fallbackAt?: number;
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
const DEFAULT_MAX_MB = 500;
const MAX_ALLOWED_MB = 500;
const DOWNLOAD_TIMEOUT_MS = 600_000;
const PACKAGING_TIMEOUT_MS = 600_000;
const IMPORT_TIMEOUT_MS = 25 * 60_000;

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
  return Math.min(Math.floor(n), MAX_ALLOWED_MB) * 1024 * 1024;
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

function safeSequence(value: unknown) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function clearRetry(rt: Runtime) {
  clearTimeout(rt.retry?.timer);
  rt.retry = undefined;
}

function fallbackToWeb(accountId: string, rt: Runtime) {
  if (!rt.ready || !rt.api || process.env.ZALO_DESK_HISTORY_SYNC === "0" ||
      Date.now() - (rt.fallbackAt ?? 0) < 60_000) return;
  rt.fallbackAt = Date.now();
  void import("./history-sync").then(({ startConnectHistoryCatchUp }) => {
    if (rt.api && rt.ready && !rt.cancel.signal.aborted) return startConnectHistoryCatchUp(accountId, rt.api);
  }).catch(() => console.warn("[zalo-desk] web fallback failed", accountId));
}

export function cancelPhoneSync(accountId: string): void {
  const rt = runtimes().get(accountId);
  if (!rt) return;
  clearConfirmTimer(rt);
  clearTimeout(rt.autoTimer);
  clearRetry(rt);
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
      console.warn("[zalo-desk] phone timeout", accountId, { phase, elapsedMs: Date.now() - (rt.requestedAt ?? Date.now()) });
      rt.phase = "error";
      rt.detail = phase === "packaging"
        ? "Sau 10 phút Desk vẫn chưa nhận được bản sao lưu. Giữ Zalo mở trên điện thoại rồi thử lại."
        : "Hết thời gian xác nhận. Mở Zalo trên điện thoại rồi bấm Đồng bộ lại.";
      if (phase === "packaging") fallbackToWeb(accountId, rt);
      rt.privateKey = "";
      void rt.api?.cancelPullMobile({ public_key: key, pc_name: rt.pcName }).catch(() => undefined);
      await publishPhoneState(accountId);
    }).catch(() => undefined);
  }, phase === "packaging" ? PACKAGING_TIMEOUT_MS : CONFIRM_TIMEOUT_MS);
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
  if (rt.retry && opts.force && !opts.tempKey) {
    const { backup } = rt.retry;
    clearRetry(rt);
    rt.phase = "importing";
    rt.detail = "Đang nhập tiếp từ đợt đã lưu…";
    // Start behind this handshake so the POST can return immediately.
    void enqueue(accountId, () => runImport(accountId, rt, backup, false))
      .catch(() => console.warn("[zalo-desk] resume failed", accountId));
    return { started: true };
  }
  const row = await prisma.zaloDeskAccount.findUnique({
    where: { id: accountId },
    select: { lastPhoneSyncAt: true, phoneSyncFromSeqId: true },
  });
  if (!opts.tempKey && !opts.force && row?.lastPhoneSyncAt &&
      Date.now() - row.lastPhoneSyncAt.getTime() < cooldownMs()) {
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

  clearRetry(rt);
  const fromSeqId = safeSequence(row?.phoneSyncFromSeqId);
  rt.requestedAt = Date.now();
  rt.inserted = 0;
  rt.updated = 0;
  let session;
  try {
    session = await withSyncTimeout(rt.api.requestSyncFromPhone({
      pcName: PC_NAME,
      fromSeqId,
      tempKey: opts.tempKey || "",
    }), 12_000);
  } catch {
    if (rt.cancel.signal.aborted) return { started: false, reason: "not_connected" };
    console.warn("[zalo-desk] phone request failed", accountId);
    fallbackToWeb(accountId, rt);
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
    `[zalo-desk] phone sync requested account=${accountId} tempKey=${Boolean(opts.tempKey)} incremental=${fromSeqId > 0}`,
  );
  await publishPhoneState(accountId);
  return { started: true };
}

// Run one memory-intensive decode at a time across all campus accounts.
declare global {
  // eslint-disable-next-line no-var
  var __deskImportQueue: Promise<void> | undefined;
}

async function runImport(accountId: string, rt: Runtime, backup: Backup, allowRetry: boolean) {
  const { api, cancel: { signal } } = rt;
  if (!api || signal.aborted) return;
  const previous = globalThis.__deskImportQueue ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  globalThis.__deskImportQueue = gate;
  const checkpoint = backup.checkpoint;
  rt.detail = "Đang chờ nhập bản sao lưu…";
  await publishPhoneState(accountId).catch(() => undefined);
  await previous;
  const timer = AbortSignal.timeout(IMPORT_TIMEOUT_MS);
  const importSignal = AbortSignal.any([signal, timer]);
  try {
    if (signal.aborted) return;
    const { inserted, updated } = await importPhoneBackup({
      ...backup, api, accountId, signal: importSignal,
      maxPlainBytes: maxCryptBytes() * 4,
      onProgress: detail => {
        if (importSignal.aborted) return;
        rt.detail = detail;
        rt.inserted = checkpoint.inserted;
        rt.updated = checkpoint.updated;
        void publishPhoneState(accountId).catch(() => undefined);
      },
    });
    importSignal.throwIfAborted();
    const aliasesSynced = await syncDeskAliases(accountId, api, true);
    importSignal.throwIfAborted();
    // from_seq_id is a lower bound, not a message ID or a timestamp. Only
    // reuse a positive SDK value after every page has committed successfully.
    const saved = await prisma.zaloDeskAccount.updateMany({
      where: { id: accountId, zaloOwnId: api.getOwnId() },
      data: {
        lastPhoneSyncAt: new Date(), lastPhoneSyncInserted: inserted,
        phoneSyncFromSeqId: backup.fromSeqId ? BigInt(backup.fromSeqId) : null,
      },
    });
    if (signal.aborted) return;
    if (!saved.count) throw new Error("STALE_SYNC");
    rt.phase = "done";
    rt.detail = inserted || updated
      ? `Đã thêm ${inserted} tin và cập nhật ${updated} tin từ điện thoại.`
      : "Đã kiểm tra bản sao lưu. Không có tin mới trong khoảng đồng bộ.";
    if (!aliasesSynced) rt.detail += " Chưa đồng bộ được tên gợi nhớ từ Zalo.";
  } catch (error) {
    if (signal.aborted) return;
    const message = error instanceof Error ? error.message : "";
    const reason = timer.aborted ? "SYNC_TIMEOUT" :
      ["PARTIAL_IMPORT", "PHONE_SYNC_TOO_LARGE", "NO_READABLE_THREADS", "TRUNCATED_BACKUP", "XZ_DECOMPRESS_FAILED"]
        .includes(message) ? message : "IMPORT_FAILED";
    console.warn("[zalo-desk] phone import failed", accountId, {
      reason, pagesStarted: checkpoint.offsets.size, inserted: checkpoint.inserted, updated: checkpoint.updated,
    });
    rt.phase = "error";
    const resumable = allowRetry && message !== "STALE_SYNC" &&
      (reason === "PARTIAL_IMPORT" || reason === "SYNC_TIMEOUT" || checkpoint.offsets.size > 0);
    if (resumable) {
      const expiry = setTimeout(() => {
        clearRetry(rt);
        rt.detail = "Đã hết hạn nhập tiếp. Bấm Đồng bộ lại để nhận bản sao lưu mới.";
        void publishPhoneState(accountId).catch(() => undefined);
      }, 600_000);
      expiry.unref();
      rt.retry = { backup, timer: expiry };
      rt.detail = `Đã lưu ${checkpoint.inserted} tin mới. Bấm Đồng bộ lại trong 10 phút để nhập tiếp từ đợt chưa xong.`;
    } else {
      rt.detail = reason === "PHONE_SYNC_TOO_LARGE"
        ? "Dữ liệu sau giải nén vượt giới hạn Desk."
        : reason === "NO_READABLE_THREADS" ? "Không đọc được hội thoại trong bản sao lưu."
        : `Chưa nhập xong bản sao lưu. Đã lưu ${checkpoint.inserted} tin mới. Vui lòng đồng bộ lại.`;
    }
  } finally {
    release();
    rt.inserted = checkpoint.inserted;
    rt.updated = checkpoint.updated;
    if (!signal.aborted) await publishPhoneState(accountId).catch(() => undefined);
  }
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
  let info = event.data.db_info;
  if (typeof info === "string") {
    try { info = JSON.parse(info); } catch { info = {}; }
  }
  const counts = typeof info === "object" ? info?.backup_db : undefined;
  console.info("[zalo-desk] phone transfer ready", accountId, {
    messages: Number(counts?.msg_total) || 0, threads: Number(counts?.msg_thread) || 0,
    fileSize, elapsedMs: Date.now() - (rt.requestedAt ?? Date.now()),
    full: Number(event.data.is_full_transfer) === 1,
  });
  if (fileSize > maxCryptBytes()) {
    rt.phase = "error";
    rt.detail = `Bản sao lưu ${Math.ceil(fileSize / 1048576)} MB vượt giới hạn ${maxCryptBytes() / 1048576} MB của Desk.`;
    fallbackToWeb(accountId, rt);
    rt.privateKey = "";
    await publishPhoneState(accountId);
    return;
  }

  rt.phase = "importing";
  rt.detail = "Đang tải tin nhắn cũ từ điện thoại…";
  const signal = rt.cancel.signal;
  let total = 0;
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
    const stopReading = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener("abort", stopReading, { once: true });
    const chunks: Uint8Array[] = [];
    const target = Number.isSafeInteger(fileSize) && fileSize > 0 ? Buffer.allocUnsafe(fileSize) : null;
    const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS;
    try {
      while (!signal.aborted) {
        if (Date.now() >= deadline) throw new Error("SYNC_TIMEOUT");
        const { done, value } = await withSyncTimeout(reader.read(), Math.max(1, deadline - Date.now()));
        if (done) break;
        total += value.byteLength;
        if (total > maxCryptBytes()) throw new Error("PHONE_SYNC_TOO_LARGE");
        if (target) {
          if (total > target.length) throw new Error("DOWNLOAD_FAILED");
          target.set(value, total - value.byteLength);
        } else chunks.push(value);
      }
    } finally {
      signal.removeEventListener("abort", stopReading);
      stopReading();
    }
    if (signal.aborted) return;
    if (!total || (target && total !== target.length)) throw new Error("DOWNLOAD_FAILED");
    const cryptBytes = target ?? Buffer.concat(chunks, total);
    chunks.length = 0;
    const privateKey = rt.privateKey;
    rt.privateKey = "";
    console.info("[zalo-desk] phone downloaded", accountId, { bytes: total });
    await runImport(accountId, rt, {
      cryptBytes, privateKey, encryptedKey: event.data.encrypted_key,
      fromSeqId: safeSequence(event.data.from_seq_id), checkpoint: newCheckpoint(),
    }, true);
  } catch (err) {
    if (signal.aborted) return;
    const reason = err instanceof Error && ["SYNC_TIMEOUT", "PHONE_SYNC_TOO_LARGE"].includes(err.message)
      ? err.message : "DOWNLOAD_FAILED";
    console.warn("[zalo-desk] phone download failed", accountId, { reason, bytes: total });
    rt.phase = "error";
    rt.detail = reason === "PHONE_SYNC_TOO_LARGE" ? "Bản sao lưu quá lớn so với giới hạn Desk."
      : reason === "SYNC_TIMEOUT" ? "Hết thời gian tải bản sao lưu. Vui lòng đồng bộ lại."
      : "Không tải được bản sao lưu từ Zalo. Vui lòng đồng bộ lại.";
    rt.privateKey = "";
    fallbackToWeb(accountId, rt);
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
      console.info("[zalo-desk] phone packaging", accountId);
      rt.detail = "Điện thoại đang đóng gói tin nhắn. Giữ Zalo mở trên điện thoại…";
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
    const code = Number.isSafeInteger(event.data.error_code) ? event.data.error_code : null;
    console.warn("[zalo-desk] phone sync transfer_error", accountId, {
      phase: rt.phase, code, status: Number(event.data.status), canRetry: Number(event.data.can_retry),
      elapsedMs: Date.now() - (rt.requestedAt ?? Date.now()),
    });
    rt.phase = "error";
    const suffix = code === null ? "" : ` (mã ${code})`;
    rt.detail = `Zalo dừng chuyển dữ liệu${suffix} trước khi Desk nhận được bản sao lưu. Giữ Zalo mở trên điện thoại, kiểm tra mạng rồi thử lại.`;
    rt.privateKey = "";
    fallbackToWeb(accountId, rt);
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
