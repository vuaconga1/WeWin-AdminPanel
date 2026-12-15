import "server-only";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SyncEventType, type API, type SyncEvent } from "zca-js";
import { prisma } from "@/lib/db";
import { publishDeskAccountStatus } from "@/lib/zalo-desk/realtime";
import type { ZaloDeskAccountDto } from "@/lib/zalo-desk/realtime-events";
import { leanAccountSelect, toAccountDto } from "@/lib/zalo-desk/store";
import { importPhoneBackup } from "@/lib/zalo-desk/zdb-import";

export type PhoneSyncPhase = NonNullable<ZaloDeskAccountDto["phoneSyncPhase"]>;

type Runtime = {
  api: API | null;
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

function armConfirmTimeout(accountId: string): void {
  const rt = ensure(accountId);
  clearConfirmTimer(rt);
  rt.confirmTimer = setTimeout(() => {
    void enqueue(accountId, async () => {
      const current = runtimes().get(accountId);
      if (!current || current.phase !== "awaiting_confirm") return;
      const api = current.api;
      const publicKey = current.publicKeyBase64;
      clearConfirmTimer(current);
      if (api && publicKey) {
        await api
          .cancelPullMobile({
            public_key: publicKey,
            pc_name: current.pcName || PC_NAME,
          })
          .catch(() => undefined);
      }
      current.phase = "error";
      current.detail =
        "Hết thời gian chờ. Mở Zalo trên điện thoại và bấm Đồng bộ lại.";
      current.privateKey = "";
      await publishPhoneState(accountId);
    });
  }, CONFIRM_TIMEOUT_MS);
}

async function beginPull(
  accountId: string,
  opts: { tempKey?: string; force?: boolean },
): Promise<{ started: boolean; skipped?: boolean; reason?: string }> {
  if (!phoneSyncEnabled()) {
    return { started: false, skipped: true, reason: "disabled" };
  }
  const rt = ensure(accountId);
  if (!rt.api) return { started: false, reason: "not_connected" };
  const replaceConfirm =
    (Boolean(opts.tempKey) || Boolean(opts.force)) &&
    rt.phase === "awaiting_confirm";
  if (busy(rt) && !replaceConfirm) {
    return { started: false, reason: "in_flight" };
  }
  if (!opts.tempKey && !opts.force && (await withinCooldown(accountId))) {
    return { started: false, skipped: true, reason: "cooldown" };
  }

  if (rt.publicKeyBase64 && rt.phase === "awaiting_confirm") {
    await rt.api
      .cancelPullMobile({
        public_key: rt.publicKeyBase64,
        pc_name: rt.pcName || PC_NAME,
      })
      .catch(() => undefined);
  }

  const session = await rt.api.requestSyncFromPhone({
    pcName: PC_NAME,
    tempKey: opts.tempKey || "",
  });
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
    armConfirmTimeout(accountId);
  }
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
  await publishPhoneState(accountId);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wewin-zalo-sync-"));
  try {
    const dl = await api.getSyncData({
      url: event.data.url,
      encrypted_key: event.data.encrypted_key,
      file_name: "backup.db.crypt",
      file_size: event.data.file_size,
      checksum_code: event.data.checksum_code,
      from_seq_id: event.data.from_seq_id,
      is_full_transfer: event.data.is_full_transfer,
      savePath: dir,
    });
    if (!dl.success || !dl.data?.file_path) {
      throw new Error(dl.error || "DOWNLOAD_FAILED");
    }
    const resolved = path.resolve(dl.data.file_path);
    const root = path.resolve(dir);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error("UNSAFE_SYNC_PATH");
    }
    const cryptBytes = await fs.readFile(resolved);
    const privateKey = rt.privateKey;
    const { inserted, updated } = await importPhoneBackup({
      api,
      accountId,
      cryptBytes,
      privateKey,
      encryptedKey: event.data.encrypted_key,
      maxPlainBytes: maxCryptBytes() * 4,
      onProgress: (detail) => {
        const current = runtimes().get(accountId);
        if (!current) return;
        current.detail = detail;
        void publishPhoneState(accountId).catch(() => undefined);
      },
    });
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
    console.warn("[zalo-desk] phone sync import failed", accountId, err);
    const message = err instanceof Error ? err.message : String(err);
    rt.phase = "error";
    rt.detail = message.includes("PHONE_SYNC_TOO_LARGE")
      ? "Bản sao lưu quá lớn so với giới hạn Desk."
      : "Không giải mã/nhập được gói tin từ điện thoại. Thử Đồng bộ lại.";
    rt.privateKey = "";
    await publishPhoneState(accountId);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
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
  if (event.type === SyncEventType.USER_CONFIRM) {
    clearConfirmTimer(rt);
    if (event.data.user_action === 1) {
      rt.phase = "packaging";
      rt.detail = "Điện thoại đang đóng gói tin nhắn…";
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
    // After download/import starts (or finishes), Zalo sometimes emits a
    // trailing transfer_error with code 0 — ignore so we keep the real status.
    if (
      rt.phase === "importing" ||
      rt.phase === "done" ||
      rt.phase === "error" ||
      rt.phase === "declined"
    ) {
      console.warn(
        "[zalo-desk] phone sync transfer_error ignored",
        accountId,
        rt.phase,
        event.data.error_code,
        event.data.error_msg,
      );
      return;
    }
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

/** Listen for the phone backup handshake. Does not prompt by itself. */
export function attachPhoneSyncListener(accountId: string, api: API): void {
  const rt = ensure(accountId);
  rt.api = api;
  api.listener.on("sync_event", (event: SyncEvent) => {
    void enqueue(accountId, () => onSyncEvent(accountId, event)).catch((err) => {
      console.warn("[zalo-desk] phone sync event failed", accountId, err);
    });
  });
}

/**
 * Ask the phone to upload recent history (Zalo PC "sync messages" prompt).
 * QR logins that opted in arrive as tempKey and skip the confirm dialog.
 */
export function requestPhoneMessageSync(
  accountId: string,
  api: API,
  opts?: { force?: boolean },
): Promise<{ started: boolean; skipped?: boolean; reason?: string }> {
  const rt = ensure(accountId);
  rt.api = api;
  return enqueue(accountId, () =>
    beginPull(accountId, { force: Boolean(opts?.force) }),
  );
}
