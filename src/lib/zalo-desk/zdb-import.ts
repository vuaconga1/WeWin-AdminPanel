import "server-only";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { getHistoryDays } from "@/lib/zalo-desk/history-sync";
import { parseDeskMessageContent } from "@/lib/zalo-desk/media-parse";
import {
  mapMobileIdsToWeb,
  repairPhoneSyncProfiles,
} from "@/lib/zalo-desk/profile";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import {
  toConversationDto,
  upsertInboundMessage,
} from "@/lib/zalo-desk/store";

type SqliteStatement = {
  all: (...args: unknown[]) => Array<Record<string, unknown>>;
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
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

const MAX_THREADS = 80;
const MAX_PER_THREAD = 200;
const MAX_TOTAL = 3_000;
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
      return Buffer.from(await decompressXzNative(candidate));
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

function msgTypeName(msgTypeNum: number, content: unknown): string {
  const obj =
    content && typeof content === "object" && !Array.isArray(content)
      ? (content as Record<string, unknown>)
      : null;
  const action = typeof obj?.action === "string" ? obj.action.toLowerCase() : "";
  const type = typeof obj?.type === "string" ? obj.type.toLowerCase() : "";
  // Phone ZDB often stores stickers as `["cateId,stickerId"]` with msgType 0.
  if (
    Array.isArray(content) ||
    (typeof content === "string" &&
      content.trim().startsWith("[") &&
      /^\s*\[\s*"?\d/.test(content))
  ) {
    return "chat.sticker";
  }
  if (msgTypeNum === 10) return "chat.sticker";
  if (msgTypeNum === 6) return "chat.voice";
  // Client type 38 = chat.recommended (missed call / contact card).
  if (
    msgTypeNum === 38 ||
    action.includes("misscall") ||
    action.includes("recommended") ||
    type.includes("misscall")
  ) {
    return "chat.recommended";
  }
  if (msgTypeNum === 22 || action.includes("file") || type.includes("file")) {
    return "share.file";
  }
  if (
    msgTypeNum === 4 ||
    action.includes("video") ||
    type.includes("video")
  ) {
    return "chat.video.msg";
  }
  if (
    msgTypeNum === 1 ||
    msgTypeNum === 2 ||
    msgTypeNum === 3 ||
    msgTypeNum === 19 ||
    msgTypeNum === 23 ||
    action.includes("photo") ||
    action.includes("image") ||
    type.includes("photo")
  ) {
    return "chat.photo";
  }
  return "";
}

function parseBackupBody(msgTypeNum: number, raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) return parseDeskMessageContent({ content: "" });
  let content: unknown = trimmed;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      content = JSON.parse(trimmed) as unknown;
    } catch {
      content = trimmed;
    }
  }
  return parseDeskMessageContent({
    msgType: msgTypeName(msgTypeNum, content),
    content,
  });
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
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < noiseIds.length; i += NOISE_CHUNK) {
    const chunk = noiseIds.slice(i, i + NOISE_CHUNK);
    try {
      const raw = await api.decryptGids(chunk);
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
    } catch (err) {
      console.warn("[zalo-desk] decryptGids soft-fail", err);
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
      const res = await api.getNoisedIds(
        kind === "fids" ? { fids: chunk } : { gids: chunk },
      );
      const noises = kind === "fids" ? res.fids : res.gids;
      chunk.forEach((id, index) => {
        const noise = noises?.[index];
        if (noise && want.has(String(noise))) map.set(String(noise), id);
      });
    } catch (err) {
      console.warn("[zalo-desk] getNoisedIds soft-fail", kind, err);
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
    const friends = await api.getAllFriends();
    if (Array.isArray(friends)) {
      for (const friend of friends) {
        const id = String(friend?.userId ?? "");
        if (id) friendIds.push(id);
        if (friendIds.length >= 400) break;
      }
    }
  } catch (err) {
    console.warn("[zalo-desk] phone sync friend ids soft-fail", err);
  }
  let groupIds: string[] = [];
  try {
    const groups = await api.getAllGroups();
    groupIds = Object.keys(groups?.gridVerMap ?? {}).slice(0, 200);
  } catch (err) {
    console.warn("[zalo-desk] phone sync group ids soft-fail", err);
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
      const friends = await api.getAllFriends();
      if (Array.isArray(friends)) {
        for (const friend of friends) {
          const id = String(friend?.userId ?? "");
          if (!wantUsers.has(id)) continue;
          const title = String(friend.displayName || friend.zaloName || "").trim();
          if (title) titles.set(id, title.slice(0, 120));
        }
      }
    } catch (err) {
      console.warn("[zalo-desk] phone sync titles soft-fail", err);
    }
  }
  for (let i = 0; i < wantGroups.length; i += 20) {
    const chunk = wantGroups.slice(i, i + 20);
    try {
      const info = await api.getGroupInfo(chunk);
      const groups = info?.gridInfoMap ?? {};
      for (const id of chunk) {
        const name = String(groups[id]?.name ?? "").trim();
        if (name) titles.set(id, name.slice(0, 120));
      }
    } catch (err) {
      console.warn("[zalo-desk] phone sync group titles soft-fail", err);
    }
  }
  return titles;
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
  remaining: number;
}): Promise<{ inserted: number; threadId: string | null }> {
  const db = await openSqlite(opts.filePath);
  let inserted = 0;
  let threadId = opts.thread?.threadId ?? null;
  let title = opts.thread?.title || threadId || opts.fileName;
  const kind = opts.thread?.kind || opts.kind;
  const toWeb = (id: string) => opts.idMap.get(id) || id;
  try {
    const table = findMessageTable(db);
    if (!table) return { inserted: 0, threadId };
    const columns = db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all();
    const timeColumn = columns
      .map((col) => String(col.name ?? ""))
      .find((name) => /timestamp|^ts$|sendtime|^time$/i.test(name));
    const orderBy = timeColumn ? quoteIdent(timeColumn) : "rowid";
    const take = Math.min(MAX_PER_THREAD, opts.remaining);
    const rows = db
      .prepare(
        `SELECT * FROM ${quoteIdent(table)} ORDER BY ${orderBy} DESC LIMIT ${take}`,
      )
      .all();
    if (!threadId) {
      const inferred = inferThreadIdFromRows(rows, opts.ownId, kind);
      if (!inferred) return { inserted: 0, threadId: null };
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
        const extra = await mapMobileIdsToWeb(opts.api, { fids: senderIds });
        for (const [from, to] of extra) opts.idMap.set(from, to);
      } catch (err) {
        console.warn("[zalo-desk] sender id map soft-fail", err);
      }
    }

    const ordered = [...rows].reverse();
    for (const row of ordered) {
      if (inserted >= take) break;
      const sentAt = toSentAt(
        column(row, "TimeStamp", "Timestamp", "ts", "SendTime", "Time"),
      );
      if (!sentAt || sentAt.getTime() < opts.cutoffMs) continue;
      const rawSender = idText(
        column(row, "SenderID", "SenderId", "senderId", "uidFrom", "FromUid"),
      );
      const sender = rawSender ? toWeb(rawSender) : "";
      const contentRaw =
        cellText(
          column(row, "MsgContent", "Content", "message", "Msg"),
        ) ||
        cellText(column(row, "BinNet", "Attach"));
      const msgTypeNum = Number(
        cellText(column(row, "MsgType", "msgType")) || "0",
      );
      const parsed = parseBackupBody(
        Number.isFinite(msgTypeNum) ? msgTypeNum : 0,
        contentRaw,
      );
      const body = sanitizeText(parsed.body || "").slice(0, 8_000);
      if (!body && !parsed.mediaUrl) continue;
      const zaloMsgId = idText(
        column(row, "MsgId", "GlobalMsgId", "globalMsgId", "msgId"),
      );
      const cliMsgId = idText(
        column(row, "CliMsgId", "cliMsgId", "ClientMsgId"),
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
              : sender || threadId,
        ).slice(0, 120),
        body,
        mediaUrl: parsed.mediaUrl,
        mediaType: parsed.mediaType,
        zaloMsgId: zaloMsgId || undefined,
        cliMsgId:
          cliMsgId ||
          `bak:${threadId}:${sentAt.getTime()}:${sender}:${body.slice(0, 24)}`,
        sentAt,
        isSelf,
        countAsUnread: false,
        silent: true,
      });
      if (result === "inserted") inserted += 1;
    }
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
  return { inserted, threadId };
}

/**
 * Decrypt a Zalo phone backup (.db.crypt / ZDB4.0) and upsert messages Desk
 * does not already have. Idempotent on zaloMsgId. Does not bump unread.
 */
export async function importPhoneBackup(opts: {
  api: API;
  accountId: string;
  cryptBytes: Buffer;
  privateKey: string;
  encryptedKey: string;
  maxPlainBytes: number;
  onProgress?: (detail: string) => void;
}): Promise<number> {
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
  const unpacked = await decompressXz(xzBytes, opts.maxPlainBytes);

  const refs: Array<BackupFileRef & { offset: number; size: number }> = [];
  let offset = 0;
  const sampleNames: string[] = [];
  for (const entry of toc.entries) {
    const size = Number(entry.size) || 0;
    if (sampleNames.length < 12) sampleNames.push(String(entry.name || ""));
    const ref = parseBackupFileName(entry.name);
    if (ref && size > 0 && offset + size <= unpacked.length) {
      refs.push({ ...ref, offset, size });
    }
    offset += Math.max(size, 0);
  }

  const ownId = String(opts.api.getOwnId?.() ?? "");
  let ownNoiseId: string | null = null;
  if (ownId) {
    try {
      const ownNoise = await opts.api.getNoisedIds({ fids: [ownId] });
      ownNoiseId = ownNoise.fids?.[0] ? String(ownNoise.fids[0]) : null;
    } catch (err) {
      console.warn("[zalo-desk] own getNoisedIds soft-fail", err);
    }
  }

  const fileIds = [...new Set(refs.flatMap((ref) => ref.noiseIds))];
  // Phone ZDB uses short mobile ids (and sometimes noised ids). Prefer
  // getNoisedIds (mobile → web), then decryptGids for leftover long ids.
  const mobileFids = fileIds.filter((id) =>
    refs.some((ref) => ref.kind === "user" && ref.noiseIds.includes(id)),
  );
  const mobileGids = fileIds.filter((id) =>
    refs.some((ref) => ref.kind === "group" && ref.noiseIds.includes(id)),
  );
  const idMap = await mapMobileIdsToWeb(opts.api, {
    fids: mobileFids,
    gids: mobileGids,
  });
  const stillMissing = fileIds.filter((id) => !idMap.has(id));
  if (stillMissing.length > 0) {
    const decrypted = await decryptNoiseIds(opts.api, stillMissing);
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

  type WorkItem = BackupFileRef & {
    offset: number;
    size: number;
    thread: ResolvedThread | null;
  };
  const work: WorkItem[] = [];
  for (const ref of refs.slice(0, MAX_THREADS)) {
    const rawThreadId = resolveThreadId(ref, idMap, ownId, ownNoiseId);
    const threadId = rawThreadId
      ? idMap.get(rawThreadId) || rawThreadId
      : null;
    work.push({
      ...ref,
      thread: threadId
        ? { ...ref, threadId, title: threadId }
        : null,
    });
  }

  // Pre-map every short id we will ingest so sender UIDs also become web ids.
  const preMapFids = [
    ...work.flatMap((item) =>
      item.kind === "user" ? item.noiseIds : [],
    ),
    ...[...idMap.keys()],
  ];
  const preMapGids = work.flatMap((item) =>
    item.kind === "group" ? item.noiseIds : [],
  );
  const webMap = await mapMobileIdsToWeb(opts.api, {
    fids: preMapFids,
    gids: preMapGids,
  });
  for (const [from, to] of webMap) idMap.set(from, to);

  const mapped = work.filter((item) => item.thread);
  for (const item of mapped) {
    if (!item.thread) continue;
    item.thread.threadId =
      idMap.get(item.thread.threadId) || item.thread.threadId;
    item.thread.title = item.thread.threadId;
  }
  const titles = await loadTitles(
    opts.api,
    mapped.map((item) => item.thread!),
  );
  for (const item of mapped) {
    if (!item.thread) continue;
    const title = titles.get(item.thread.threadId);
    if (title) item.thread.title = title;
  }

  console.info(
    `[zalo-desk] phone backup toc account=${opts.accountId} entries=${toc.entries.length} refs=${refs.length} mapped=${mapped.length} unresolved=${unresolved.length} sample=${JSON.stringify(sampleNames)}`,
  );

  const cutoffMs = Date.now() - getHistoryDays() * 86_400_000;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wewin-zalo-zdb-"));
  let inserted = 0;
  let filesUsed = 0;
  try {
    for (let index = 0; index < work.length; index += 1) {
      if (inserted >= MAX_TOTAL) break;
      const item = work[index];
      if (!item) continue;
      const filePath = path.join(dir, `${index}.db`);
      await fs.writeFile(
        filePath,
        unpacked.subarray(item.offset, item.offset + item.size),
      );
      try {
        const result = await ingestSqliteFile({
          api: opts.api,
          filePath,
          accountId: opts.accountId,
          ownId,
          ownMobileIds,
          idMap,
          thread: item.thread,
          kind: item.kind,
          fileName: item.fileName,
          cutoffMs,
          remaining: MAX_TOTAL - inserted,
        });
        if (result.threadId) filesUsed += 1;
        inserted += result.inserted;
        if (result.inserted > 0 && result.threadId) {
          const fresh = await prisma.zaloDeskConversation.findUnique({
            where: {
              accountId_threadId: {
                accountId: opts.accountId,
                threadId: result.threadId,
              },
            },
          });
          if (fresh) publishDeskConversationUpsert(toConversationDto(fresh));
        }
      } catch (err) {
        console.warn(
          "[zalo-desk] phone sync thread soft-fail",
          item.fileName,
          err,
        );
      }
      if (index % 5 === 0) {
        opts.onProgress?.(
          `Đang nhập tin từ điện thoại (${index + 1}/${work.length})…`,
        );
      }
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  opts.onProgress?.("Đang cập nhật tên và avatar hội thoại…");
  try {
    await repairPhoneSyncProfiles(opts.api, opts.accountId);
  } catch (err) {
    console.warn("[zalo-desk] phone sync profile repair soft-fail", err);
  }

  console.info(
    `[zalo-desk] phone backup imported account=${opts.accountId} files=${filesUsed}/${work.length} inserted=${inserted}`,
  );
  return inserted;
}
