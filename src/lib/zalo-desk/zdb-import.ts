import "server-only";
import { spawn } from "node:child_process";
import { setImmediate as yieldToServer } from "node:timers/promises";
import { withSyncTimeout } from "./sync-timeout";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { getHistoryDays } from "@/lib/zalo-desk/history-sync";
import { parseBackupMedia } from "@/lib/zalo-desk/backup-media";
import {
  mapMobileIdsToWeb,
  repairPhoneSyncProfiles,
} from "@/lib/zalo-desk/profile";
import {
  upsertInboundMessage,
} from "@/lib/zalo-desk/store";

type SqliteStatement = {
  all: (...args: unknown[]) => Array<Record<string, unknown>>;
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
  setReadBigInts: (enabled: boolean) => void;
};

type SqliteDatabase = {
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
};

type SqliteModule = {
  DatabaseSync: new (
    location: string,
    options?: { readOnly?: boolean },
  ) => SqliteDatabase;
};

const PAGE_SIZE = 100;
const NOISE_CHUNK = 40;

export type BackupFileKind = "user" | "group";

export type BackupFileRef = {
  fileName: string;
  kind: BackupFileKind;
  noiseIds: string[];
};

const USER_FILE = /^3_([^_]+)_([^_]+)\.db$/i;
const GROUP_FILE = /^4_(.+)\.db$/i;
const GROUP_FILE_ALT = /^group[_-]?(.+)\.db$/i;
const PLAIN_UID_FILE = /^(\d{6,20})\.db$/i;

export function parseBackupFileName(name: string): BackupFileRef | null {
  const base = (name.split(/[\\/]/).pop() || name).trim();
  if (!base || !/\.db$/i.test(base)) return null;
  const user = USER_FILE.exec(base);
  if (user?.[1] && user[2]) {
    return { fileName: base, kind: "user", noiseIds: [user[1], user[2]] };
  }
  const group = GROUP_FILE.exec(base) || GROUP_FILE_ALT.exec(base);
  if (group?.[1]) {
    const noiseIds = group[1].split("_").filter(Boolean);
    if (noiseIds.length === 0) return null;
    return { fileName: base, kind: "group", noiseIds };
  }
  const plain = PLAIN_UID_FILE.exec(base);
  if (plain?.[1]) {
    return { fileName: base, kind: "user", noiseIds: [plain[1]] };
  }
  // Unknown .db name — still ingest; thread id inferred from ChatContent.
  return { fileName: base, kind: "user", noiseIds: [] };
}

function looksLikeUid(value: string): boolean {
  return /^\d{6,20}$/.test(value);
}

function findXzStart(buf: Buffer): number {
  // FD 37 7A 58 5A 00 — standard XZ magic
  for (let i = 0; i < Math.min(buf.length - 5, 64); i += 1) {
    if (
      buf[i] === 0xfd &&
      buf[i + 1] === 0x37 &&
      buf[i + 2] === 0x7a &&
      buf[i + 3] === 0x58 &&
      buf[i + 4] === 0x5a &&
      buf[i + 5] === 0x00
    ) {
      return i;
    }
  }
  return 0;
}

/**
 * Zalo ZDB often has a second XZ stream / AES junk after the first stream.
 * @napi-rs/lzma rejects trailing bytes, so try the *first* valid stream footer
 * (shortest) before longer prefixes or the raw buffer.
 */
function xzStreamCandidates(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  const seen = new Set<number>();
  const push = (slice: Buffer) => {
    if (slice.length < 32 || seen.has(slice.length)) return;
    seen.add(slice.length);
    out.push(slice);
  };

  if (buf.length < 32) {
    push(buf);
    return out;
  }

  const headerFlags0 = buf[6];
  const headerFlags1 = buf[7];
  // Ascending scan → first stream footer comes first (fixes concatenated XZ).
  for (let end = 32; end <= buf.length; end += 1) {
    if (buf[end - 2] !== 0x59 || buf[end - 1] !== 0x5a) continue;
    const footerStart = end - 12;
    if (footerStart < 12) continue;
    if (
      buf[footerStart + 8] !== headerFlags0 ||
      buf[footerStart + 9] !== headerFlags1
    ) {
      continue;
    }
    const backwardSize = buf.readUInt32LE(footerStart + 4);
    const indexSize = (backwardSize + 1) * 4;
    if (indexSize < 8 || indexSize > end - 24) continue;
    push(buf.subarray(0, end));
    if (out.length >= 6) break;
  }

  let trimmed = buf.length;
  while (trimmed > 32 && buf[trimmed - 1] === 0) trimmed -= 1;
  if (trimmed < buf.length) push(buf.subarray(0, trimmed));
  push(buf);
  return out;
}

async function loadXzDecompress(): Promise<
  (input: Buffer | Uint8Array) => Promise<Buffer | Uint8Array>
> {
  // Dynamic load keeps webpack from parsing the native .node binary.
  const load = new Function(
    "return import('@napi-rs/lzma/xz')",
  ) as () => Promise<{
    decompress: (input: Buffer | Uint8Array) => Promise<Buffer | Uint8Array>;
  }>;
  const mod = await load();
  return mod.decompress;
}

async function decompressXzPayload(payload: Buffer): Promise<Buffer> {
  const decompressXzNative = await loadXzDecompress();
  const candidates = xzStreamCandidates(payload);
  let lastErr: unknown;
  for (const candidate of candidates) {
    try {
      const bytes = await decompressXzNative(candidate);
      return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } catch (err) {
      lastErr = err;
    }
  }
  console.warn(
    `[zalo-desk] xz decompress failed payload=${payload.length} candidates=${candidates
      .map((c) => c.length)
      .join(",")}`,
  );
  throw lastErr instanceof Error
    ? lastErr
    : new Error("XZ_DECOMPRESS_FAILED");
}

export async function decompressXz(
  input: Uint8Array,
  maxBytes: number,
): Promise<Buffer> {
  const source = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const start = findXzStart(source);
  const payload = start > 0 ? source.subarray(start) : source;
  const plain = await decompressXzPayload(payload);
  if (plain.length > maxBytes) {
    throw new Error("PHONE_SYNC_TOO_LARGE");
  }
  return plain;
}

// VPS runs xz with a bounded dictionary. Split output directly into private
// SQLite files so the expanded archive is never held in the Node heap.
async function* unpackChunks(payload: Buffer, limit: number, signal: AbortSignal) {
  if (process.platform !== "linux") {
    yield await decompressXz(payload, limit);
    return;
  }
  const child = spawn("/usr/bin/xz", ["-dc", "--single-stream", "--memlimit-decompress=96MiB"], {
    signal, stdio: ["pipe", "pipe", "ignore"],
  });
  const finished = new Promise<boolean>(resolve => {
    child.once("error", () => resolve(false));
    child.once("close", code => resolve(code === 0));
  });
  // --single-stream can close stdin early when a phone appends padding.
  child.stdin.on("error", () => undefined);
  child.stdin.end(payload.subarray(findXzStart(payload)));
  try {
    let size = 0;
    for await (const chunk of child.stdout) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > limit) throw new Error("PHONE_SYNC_TOO_LARGE");
      yield chunk as Buffer;
    }
    if (!await finished) throw new Error("XZ_DECOMPRESS_FAILED");
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

type StagedFile = BackupFileRef & { index: number; filePath: string; newest: number };
async function stageFiles(dir: string, entries: Array<{ name: string; size: number }>,
  payload: Buffer, limit: number, signal: AbortSignal) {
  const files: StagedFile[] = [];
  const sizes = entries.filter(entry => entry.size > 0);
  const expected = sizes.reduce((n, entry) => n + entry.size, 0);
  if (expected > limit) throw new Error("PHONE_SYNC_TOO_LARGE");
  let index = 0;
  let written = 0;
  let handle: fs.FileHandle | undefined;
  try {
    for await (const chunk of unpackChunks(payload, limit, signal)) {
      let pos = 0;
      while (pos < chunk.length && index < sizes.length) {
        signal.throwIfAborted();
        const entry = sizes[index];
        if (!written) {
          const ref = parseBackupFileName(entry.name);
          if (ref) {
            const filePath = path.join(dir, `${index}.db`);
            handle = await fs.open(filePath, "wx", 0o600);
            files.push({ ...ref, filePath, index, newest: 0 });
          }
        }
        const length = Math.min(entry.size - written, chunk.length - pos);
        if (handle) await handle.writeFile(chunk.subarray(pos, pos + length));
        pos += length;
        written += length;
        if (written === entry.size) {
          await handle?.close();
          handle = undefined;
          written = 0;
          index++;
        }
      }
    }
    if (index !== sizes.length) throw new Error("TRUNCATED_BACKUP");
    return files;
  } finally {
    await handle?.close();
  }
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.replaceAll("\u0000", "");
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Buffer.isBuffer(value)) {
    return value.toString("utf8").replaceAll("\u0000", "");
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("utf8").replaceAll("\u0000", "");
  }
  return "";
}

function sanitizeText(value: string): string {
  return value.replaceAll("\u0000", "");
}

function idText(value: unknown): string {
  const text = cellText(value).trim();
  if (!text || text === "0" || text === "null") return "";
  return text;
}

function column(
  row: Record<string, unknown>,
  ...names: string[]
): unknown {
  const keys = Object.keys(row);
  for (const name of names) {
    const hit = keys.find((key) => key.toLowerCase() === name.toLowerCase());
    if (!hit) continue;
    const value = row[hit];
    if (value == null || value === "") continue;
    return value;
  }
  return undefined;
}

// A zero placeholder in one column must not mask a real ID in another.
function backupMessageId(row: Record<string, unknown>, ...names: string[]) {
  for (const name of names) {
    const id = idText(column(row, name));
    if (/^[1-9]\d*$/.test(id)) return id;
  }
  return undefined;
}

function toSentAt(raw: unknown): Date | null {
  const text = cellText(raw).trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e11 ? n * 1000 : n;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

async function openSqlite(filePath: string): Promise<SqliteDatabase> {
  // Node 22+ built-in; load via Function so webpack/tsc do not rewrite the specifier.
  const load = new Function(
    "return import('node:sqlite')",
  ) as () => Promise<SqliteModule>;
  const mod = await load();
  return new mod.DatabaseSync(filePath, { readOnly: true });
}

function findMessageTable(db: SqliteDatabase): string | null {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .all()
    .map((row) => String(row.name ?? ""))
    .filter(Boolean);
  const preferred = tables.find(
    (name) => name.toLowerCase() === "chatcontent",
  );
  if (preferred) return preferred;
  for (const name of tables) {
    const cols = db.prepare(`PRAGMA table_info(${quoteIdent(name)})`).all();
    const joined = cols
      .map((col) => String(col.name ?? "").toLowerCase())
      .join(" ");
    if (
      joined.includes("timestamp") ||
      joined.includes("msgcontent") ||
      joined.includes("senderid")
    ) {
      return name;
    }
  }
  return tables[0] ?? null;
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

type ResolvedThread = BackupFileRef & {
  threadId: string;
  title: string;
};

function mapDecryptPayload(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (value: unknown, keyHint?: string) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (typeof child === "string" && looksLikeUid(child)) {
        out.set(key, child);
      } else if (typeof child === "object") {
        visit(child, key);
      }
      if (keyHint && typeof child === "string" && looksLikeUid(child)) {
        out.set(keyHint, child);
      }
    }
  };
  visit(raw);
  return out;
}

function uidList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => cellText(item).trim()).filter(looksLikeUid);
}

async function decryptNoiseIds(
  api: API,
  noiseIds: string[],
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < noiseIds.length; i += NOISE_CHUNK) {
    signal.throwIfAborted();
    const chunk = noiseIds.slice(i, i + NOISE_CHUNK);
    try {
      const raw = await withSyncTimeout(api.decryptGids(chunk), 8000);
      const named = mapDecryptPayload(raw);
      let namedHits = 0;
      for (const id of chunk) {
        const real = named.get(id);
        if (real) {
          map.set(id, real);
          namedHits += 1;
        }
      }
      if (namedHits > 0) continue;
      const obj =
        raw && typeof raw === "object"
          ? (raw as Record<string, unknown>)
          : null;
      const list = uidList(obj?.data ?? obj?.gids ?? obj?.uids ?? raw);
      if (list.length === chunk.length) {
        chunk.forEach((id, index) => {
          const real = list[index];
          if (real) map.set(id, real);
        });
      }
    } catch {
      console.warn("[zalo-desk] decryptGids soft-fail");
    }
  }
  return map;
}

async function noiseReverseChunk(
  api: API,
  ids: string[],
  kind: "fids" | "gids",
  want: Set<string>,
  map: Map<string, string>,
): Promise<void> {
  for (let i = 0; i < ids.length; i += NOISE_CHUNK) {
    const chunk = ids.slice(i, i + NOISE_CHUNK);
    try {
      const res = await withSyncTimeout(api.getNoisedIds(
        kind === "fids" ? { fids: chunk } : { gids: chunk },
      ), 8000);
      const noises = kind === "fids" ? res.fids : res.gids;
      chunk.forEach((id, index) => {
        const noise = noises?.[index];
        if (noise && want.has(String(noise))) map.set(String(noise), id);
      });
    } catch {
      console.warn("[zalo-desk] getNoisedIds soft-fail", kind);
    }
  }
}

async function reverseNoiseMap(
  api: API,
  unresolved: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (unresolved.length === 0) return map;
  const want = new Set(unresolved);
  const friendIds: string[] = [];
  const ownId = String(api.getOwnId?.() ?? "");
  if (ownId) friendIds.push(ownId);
  try {
    const friends = await withSyncTimeout(api.getAllFriends(), 8000);
    if (Array.isArray(friends)) {
      for (const friend of friends) {
        const id = String(friend?.userId ?? "");
        if (id) friendIds.push(id);
        if (friendIds.length >= 400) break;
      }
    }
  } catch {
    console.warn("[zalo-desk] phone sync friend ids soft-fail");
  }
  let groupIds: string[] = [];
  try {
    const groups = await withSyncTimeout(api.getAllGroups(), 8000);
    groupIds = Object.keys(groups?.gridVerMap ?? {}).slice(0, 200);
  } catch {
    console.warn("[zalo-desk] phone sync group ids soft-fail");
  }
  await noiseReverseChunk(api, [...new Set(friendIds)], "fids", want, map);
  await noiseReverseChunk(api, groupIds, "gids", want, map);
  return map;
}

function resolveThreadId(
  ref: BackupFileRef,
  idMap: Map<string, string>,
  ownId: string,
  ownNoiseId: string | null,
): string | null {
  // Group ZDB `4_<gid>.db` — use the group id only (never a member uid).
  if (ref.kind === "group") {
    for (const noise of ref.noiseIds) {
      const mapped = idMap.get(noise);
      if (mapped) return mapped;
    }
    const uid = ref.noiseIds.find((id) => looksLikeUid(id));
    return uid || null;
  }

  // Prefer the peer noise id for 1-1 files named 3_<ownNoise>_<friendNoise>.db
  if (ref.noiseIds.length >= 2 && ownNoiseId) {
    const peerNoise =
      ref.noiseIds.find((id) => id !== ownNoiseId) || ref.noiseIds[1] || null;
    if (peerNoise) {
      const mapped = idMap.get(peerNoise);
      if (mapped) return mapped;
      if (looksLikeUid(peerNoise)) return peerNoise;
    }
  }

  const real = ref.noiseIds
    .map((id) => idMap.get(id) || (looksLikeUid(id) ? id : ""))
    .filter(Boolean);
  if (real.length === 0) return null;
  const peer = real.find((id) => id !== ownId);
  return peer || real[real.length - 1] || null;
}

function inferThreadIdFromRows(
  rows: Array<Record<string, unknown>>,
  ownId: string,
  kind: BackupFileKind,
): string | null {
  if (kind === "group") return null;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const sender = idText(
      column(row, "SenderID", "SenderId", "senderId", "uidFrom", "FromUid"),
    );
    if (!sender || sender === ownId) continue;
    counts.set(sender, (counts.get(sender) || 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      best = id;
      bestCount = count;
    }
  }
  return best;
}

async function loadTitles(
  api: API,
  threads: Array<{ threadId: string; kind: BackupFileKind }>,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const wantUsers = new Set(
    threads.filter((row) => row.kind === "user").map((row) => row.threadId),
  );
  const wantGroups = threads
    .filter((row) => row.kind === "group")
    .map((row) => row.threadId);
  if (wantUsers.size > 0) {
    try {
      const friends = await withSyncTimeout(api.getAllFriends(), 8000);
      if (Array.isArray(friends)) {
        for (const friend of friends) {
          const id = String(friend?.userId ?? "");
          if (!wantUsers.has(id)) continue;
          const title = String(friend.displayName || friend.zaloName || "").trim();
          if (title) titles.set(id, title.slice(0, 120));
        }
      }
    } catch {
      console.warn("[zalo-desk] phone sync titles soft-fail");
    }
  }
  for (let i = 0; i < wantGroups.length; i += 20) {
    signal.throwIfAborted();
    const chunk = wantGroups.slice(i, i + 20);
    try {
      const info = await withSyncTimeout(api.getGroupInfo(chunk), 8000);
      const groups = info?.gridInfoMap ?? {};
      for (const id of chunk) {
        const name = String(groups[id]?.name ?? "").trim();
        if (name) titles.set(id, name.slice(0, 120));
      }
    } catch {
      console.warn("[zalo-desk] phone sync group titles soft-fail");
    }
  }
  return titles;
}

function messageSource(db: SqliteDatabase) {
  const table = findMessageTable(db);
  if (!table) return null;
  const name = quoteIdent(table);
  const column = db.prepare(`PRAGMA table_info(${name})`).all()
    .map(col => String(col.name))
    .find(key => /^(timestamp|ts|sendtime|time)$/i.test(key));
  if (!column) return null;
  // Some phones store seconds, others milliseconds. Normalize before sorting.
  const ts = `CAST(${quoteIdent(column)} AS INTEGER)`;
  const time = `CASE WHEN ${ts} < 100000000000 THEN ${ts} * 1000 ELSE ${ts} END`;
  return { name, time };
}

async function newestMessage(filePath: string) {
  const db = await openSqlite(filePath);
  try {
    const source = messageSource(db);
    if (!source) return null;
    const query = db.prepare(`SELECT MAX(${source.time}) AS latest FROM ${source.name}`);
    query.setReadBigInts(true);
    return Number(query.get()?.latest || 0);
  } finally {
    db.close();
  }
}

async function ingestSqliteFile(opts: {
  api: API;
  filePath: string;
  accountId: string;
  ownId: string;
  ownMobileIds: Set<string>;
  idMap: Map<string, string>;
  thread: ResolvedThread | null;
  kind: BackupFileKind;
  fileName: string;
  cutoffMs: number;
  offset: number;
  checkpoint: ImportCheckpoint;
  signal: AbortSignal;
}) {
  const db = await openSqlite(opts.filePath);
  let threadId = opts.thread?.threadId ?? null;
  let title = opts.thread?.title || threadId || opts.fileName;
  const kind = opts.thread?.kind || opts.kind;
  const toWeb = (id: string) => opts.idMap.get(id) || id;
  try {
    const source = messageSource(db);
    if (!source) throw new Error("NO_READABLE_THREADS");
    // Sort only keys, never large message blobs outside the current page.
    const messages = db.prepare(
      `SELECT * FROM ${source.name} WHERE rowid IN (
         SELECT rowid FROM ${source.name} WHERE ${source.time} >= ?
         ORDER BY ${source.time} DESC, rowid DESC LIMIT ? OFFSET ?
       ) ORDER BY ${source.time} DESC, rowid DESC`,
    );
    // SQLite INTEGER can hold Zalo IDs beyond JavaScript's safe integer range.
    messages.setReadBigInts(true);
    const rows = messages.all(opts.cutoffMs, PAGE_SIZE + 1, opts.offset);
    const more = rows.length > PAGE_SIZE;
    if (more) rows.pop();
    if (!threadId) {
      const inferred = inferThreadIdFromRows(rows, opts.ownId, kind);
      if (!inferred) throw new Error("NO_READABLE_THREADS");
      threadId = toWeb(inferred);
      title = threadId;
    } else {
      threadId = toWeb(threadId);
    }

    const senderIds: string[] = [];
    for (const row of rows) {
      const sender = idText(
        column(row, "SenderID", "SenderId", "senderId", "uidFrom", "FromUid"),
      );
      if (sender && !opts.idMap.has(sender)) senderIds.push(sender);
    }
    if (senderIds.length > 0) {
      try {
        const extra = await mapMobileIdsToWeb(opts.api, { fids: senderIds, signal: opts.signal });
        for (const [from, to] of extra) opts.idMap.set(from, to);
      } catch {
        console.warn("[zalo-desk] sender id map soft-fail");
      }
    }

    for (const row of rows) {
      opts.signal.throwIfAborted();
      const sentAt = toSentAt(
        column(row, "TimeStamp", "Timestamp", "ts", "SendTime", "Time"),
      );
      if (!sentAt || sentAt.getTime() < opts.cutoffMs) continue;
      const rawSender = idText(
        column(row, "SenderID", "SenderId", "senderId", "uidFrom", "FromUid"),
      );
      const sender = rawSender ? toWeb(rawSender) : "";
      const read = (...names: string[]) => cellText(column(row, ...names));
      const parsed = parseBackupMedia(
        Number(read("MsgType", "cliMsgType")) || 0,
        read("MsgContent", "Content", "message", "Msg"),
        ["BinNet", "Attach", "Attachment", "Params", "MsgParams", "Extra"]
          .map(key => read(key)).filter(Boolean),
        {
          url: read("MediaUrl", "Url", "SrcUrl", "Href"),
          fileUrl: read("FileUrl", "DownloadUrl"),
          videoUrl: read("VideoUrl"),
          thumb: read("ThumbUrl"),
          caption: read("Caption", "Description"),
          fileName: read("FileName"),
          stickerId: read("StickerId"),
        },
      );
      const body = sanitizeText(parsed.body || "").slice(0, 8_000);
      if (!body && !parsed.mediaUrl) continue;
      const zaloMsgId = backupMessageId(
        row, "GlobalMsgId", "global_msg_id", "MsgGlobalId", "GMsgId", "MsgId",
      );
      const cliMsgId = backupMessageId(
        row, "CliMsgId", "ClientMsgId", "client_msg_id", "CMsgId",
      );
      const isSelf =
        Boolean(opts.ownId) &&
        (sender === opts.ownId ||
          opts.ownMobileIds.has(rawSender) ||
          opts.ownMobileIds.has(sender));
      const result = await upsertInboundMessage({
        accountId: opts.accountId,
        threadId,
        threadType:
          kind === "group"
            ? ZaloDeskThreadType.GROUP
            : ZaloDeskThreadType.USER,
        title: sanitizeText(title || threadId).slice(0, 120),
        fromId: sender || (isSelf ? opts.ownId : threadId),
        fromName: sanitizeText(
          isSelf
            ? opts.ownId || "me"
            : kind === "user"
              ? title || sender || threadId
              : cellText(column(row, "SenderName", "dName")) || sender || threadId,
        ).slice(0, 120),
        body,
        mediaUrl: parsed.mediaUrl,
        mediaType: parsed.mediaType,
        thumbUrl: parsed.thumbUrl,
        meta: parsed.meta,
        zaloMsgId: zaloMsgId || undefined,
        cliMsgId:
          cliMsgId ||
          `bak:${threadId}:${sentAt.getTime()}:${sender}:${body.slice(0, 24)}`,
        sentAt,
        isSelf,
        countAsUnread: false,
        silent: true,
      });
      if (result === "inserted") opts.checkpoint.inserted++;
      if (result === "updated") opts.checkpoint.updated++;
    }
    return { threadId, more };
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}

// Offsets belong only to this exact immutable encrypted backup. They are
// never applied to another phone response (its ordering may have changed).
export type ImportCheckpoint = {
  cutoffMs: number;
  offsets: Map<number, number>;
  inserted: number;
  updated: number;
};
export function newCheckpoint(): ImportCheckpoint {
  return { cutoffMs: Date.now() - getHistoryDays() * 86_400_000, offsets: new Map(), inserted: 0, updated: 0 };
}

type ImportOptions = {
  api: API;
  signal: AbortSignal;
  accountId: string;
  cryptBytes: Buffer;
  privateKey: string;
  encryptedKey: string;
  maxPlainBytes: number;
  checkpoint: ImportCheckpoint;
  onProgress?: (detail: string) => void;
};

async function extractBackup(opts: ImportOptions, dir: string) {
  const {
    decryptWithPrivateKey,
    deriveZdbAesKey,
    decryptZdbBuffer,
    parseZdbHeader,
  } = await import("zca-js");

  const aesKey = deriveZdbAesKey(
    decryptWithPrivateKey(opts.privateKey, opts.encryptedKey),
  );
  const plain = decryptZdbBuffer(opts.cryptBytes, aesKey);
  const toc = parseZdbHeader(plain);
  const xzBytes = plain.subarray(toc.xzOffset);
  opts.onProgress?.(`Đang giải nén ${toc.entries.length} hội thoại từ điện thoại…`);
  return stageFiles(dir, toc.entries, xzBytes, opts.maxPlainBytes, opts.signal);
}

export async function importPhoneBackup(opts: ImportOptions) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wewin-zalo-zdb-"));
  try {
    const files = await extractBackup(opts, dir);
    opts.signal.throwIfAborted();
    if (!files.length) throw new Error("NO_READABLE_THREADS");
    return await ingestBackup(opts, files);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function ingestBackup(opts: ImportOptions, files: StagedFile[]) {
  const { checkpoint, signal } = opts;
  const refs: StagedFile[] = [];
  let failed = 0;
  let readable = 0;
  opts.onProgress?.(`Đang kiểm tra ${files.length} hội thoại…`);
  for (const file of files) {
    signal.throwIfAborted();
    if (checkpoint.offsets.get(file.index) === -1) {
      readable++;
      continue;
    }
    try {
      const newest = await newestMessage(file.filePath);
      if (newest === null) {
        failed++;
        continue;
      }
      readable++;
      if (newest < checkpoint.cutoffMs) continue;
      file.newest = newest;
      refs.push(file);
    } catch {
      failed++;
    }
    if (file.index % 20 === 0) await yieldToServer();
  }
  if (!readable) throw new Error("NO_READABLE_THREADS");
  refs.sort((a, b) => b.newest - a.newest);
  console.info("[zalo-desk] phone backup scan", opts.accountId, { files: files.length, readable, active: refs.length, failed });
  if (refs.length) opts.onProgress?.(`Đang xác định ${refs.length} hội thoại có tin gần đây…`);
  signal.throwIfAborted();
  const ownId = String(opts.api.getOwnId?.() ?? "");
  let ownNoiseId: string | null = null;
  if (ownId && refs.length) {
    try {
      const ownNoise = await withSyncTimeout(opts.api.getNoisedIds({ fids: [ownId] }), 8000);
      ownNoiseId = ownNoise.fids?.[0] ? String(ownNoise.fids[0]) : null;
    } catch {
      console.warn("[zalo-desk] own getNoisedIds soft-fail");
    }
  }

  const mobileFids = refs.flatMap(ref => ref.kind === "user" ? ref.noiseIds : []);
  const mobileGids = refs.flatMap(ref => ref.kind === "group" ? ref.noiseIds : []);
  const fileIds = [...new Set([...mobileFids, ...mobileGids])];
  const idMap = await mapMobileIdsToWeb(opts.api, {
    fids: mobileFids,
    gids: mobileGids, signal,
  });
  const stillMissing = fileIds.filter((id) => !idMap.has(id));
  if (stillMissing.length > 0) {
    const decrypted = await decryptNoiseIds(opts.api, stillMissing, signal);
    for (const [from, to] of decrypted) idMap.set(from, to);
  }
  const unresolved = fileIds.filter((id) => !idMap.has(id));
  if (unresolved.length > 0) {
    const reverse = await reverseNoiseMap(opts.api, unresolved);
    for (const [noise, real] of reverse) idMap.set(noise, real);
  }

  const ownMobileIds = new Set<string>();
  if (ownNoiseId) ownMobileIds.add(ownNoiseId);
  for (const [from, to] of idMap) {
    if (to === ownId) ownMobileIds.add(from);
  }

  signal.throwIfAborted();
  const work = refs.map(ref => {
    const threadId = resolveThreadId(ref, idMap, ownId, ownNoiseId);
    const thread = threadId ? { ...ref, threadId, title: threadId } : null;
    return { ...ref, thread };
  });
  const titles = await loadTitles(opts.api, work.flatMap(item => item.thread ? [item.thread] : []), signal);
  for (const item of work) {
    if (item.thread) item.thread.title = titles.get(item.thread.threadId) || item.thread.threadId;
  }

  // Round robin: visit the newest page of every active conversation before
  // returning to a busy group. Never let one group exhaust a total row cap.
  let queue = work;
  let complete = 0;
  let lastProgress = 0;
  while (queue.length) {
    const next: typeof queue = [];
    for (const item of queue) {
      signal.throwIfAborted();
      const offset = checkpoint.offsets.get(item.index) ?? 0;
      try {
        const result = await ingestSqliteFile({
          ...item, api: opts.api, accountId: opts.accountId, signal, ownId,
          ownMobileIds, idMap, cutoffMs: checkpoint.cutoffMs, offset, checkpoint,
        });
        signal.throwIfAborted();
        checkpoint.offsets.set(item.index, result.more ? offset + PAGE_SIZE : -1);
        if (result.more) {
          if (!item.thread) item.thread = { ...item, threadId: result.threadId, title: result.threadId };
          next.push(item);
        } else complete++;
      } catch (error) {
        signal.throwIfAborted();
        failed++;
        const code = error instanceof Error && "code" in error ? String(error.code) : "";
        console.warn("[zalo-desk] phone page failed", opts.accountId, {
          index: item.index, offset, code: /^(P\d{4}|ERR_SQLITE_ERROR)$/.test(code) ? code : "READ_OR_WRITE_FAILED",
        });
      }
      if (Date.now() - lastProgress >= 1000) {
        lastProgress = Date.now();
        opts.onProgress?.(`Đã thêm ${checkpoint.inserted} tin, cập nhật ${checkpoint.updated} tin. Hoàn tất ${complete}/${work.length} hội thoại.`);
      }
      await yieldToServer();
    }
    queue = next;
  }
  signal.throwIfAborted();
  const { inserted, updated } = checkpoint;
  console.info("[zalo-desk] phone backup processed", opts.accountId, { complete, failed, inserted, updated });
  if (failed) throw new Error("PARTIAL_IMPORT");
  if (inserted || updated) {
    opts.onProgress?.("Đang cập nhật tên và ảnh hội thoại…");
    try {
      await repairPhoneSyncProfiles(opts.api, opts.accountId, signal);
    } catch {
      signal.throwIfAborted();
      console.warn("[zalo-desk] phone sync profile repair incomplete", opts.accountId);
    }
  }
  return { inserted, updated };
}
