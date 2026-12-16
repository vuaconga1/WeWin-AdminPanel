// node --conditions=react-server --import tsx scripts/test-zalo-desk-sync.ts
import assert from "node:assert/strict";
import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { compress } from "@napi-rs/lzma/xz";
import { deriveZdbAesKey, generateRSAKeyPair, SyncEventType, ThreadType, Zalo, type API } from "zca-js";

// A locally generated backup exercises the actual SDK decoder and SQLite importer.
async function backup(publicKey: string) {
  const dir = await mkdtemp(join(tmpdir(), "desk-sync-test-"));
  const path = join(dir, "fixture.db");
  try {
    const db = new DatabaseSync(path);
    try {
      db.exec("CREATE TABLE ChatContent (TimeStamp INTEGER, MsgId INTEGER, SenderID INTEGER, MsgContent TEXT, global_msg_id INTEGER, CliMsgId INTEGER, client_msg_id INTEGER)");
      db.prepare("INSERT INTO ChatContent VALUES (?, 9007199254741123, 1234567, 'from phone', NULL, NULL, NULL)").run(Date.now());
      db.prepare("INSERT INTO ChatContent VALUES (?, 0, 1234567, 'both IDs', 1234567890123, 0, 1760000000000)").run(Date.now());
    } finally {
      db.close();
    }
    const bytes = await readFile(path);
    const name = "1234567.db";
    const header = Buffer.alloc(26 + name.length);
    header.write("ZDB4.0");
    header.writeUInt32BE(1, 14);
    header.writeUInt32BE(name.length, 18);
    header.write(name, 22);
    header.writeUInt32BE(bytes.length, 22 + name.length);
    const key = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", deriveZdbAesKey(key), Buffer.alloc(16));
    const content = Buffer.concat([header, await compress(bytes)]);
    return {
      encrypted_key: publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_PADDING }, key).toString("base64"),
      bytes: Buffer.concat([cipher.update(content), cipher.final()]),
    };
  } finally {
    await rm(path, { force: true });
    await rm(dir, { recursive: true });
  }
}

async function main() {
  process.env.ZALO_DESK_HISTORY_SYNC = "1";
  process.env.ZALO_DESK_PHONE_SYNC = "1";
  const id = "test-desk";
  const account = { id, status: "CONNECTED", updatedAt: new Date(), historySyncedAt: null, lastCatchUpInserted: 0 };
  const stored = new Map<string | null, { conversationId: string; body: string; cliMsgId: string | null }>();
  let scoped = false;
  const change = async ({ data }: { data: object }) => Object.assign(account, data);
  // Install an in-memory store before importing any server modules. No DB or Zalo login required.
  Object.assign(globalThis, { prisma: {
    zaloDeskAccount: { findUnique: async () => account, updateMany: change, update: change },
    zaloDeskConversation: {
      findUnique: async () => null, findMany: async () => [],
      upsert: async ({ create }) => {
        assert.equal(create.unreadCount, 0);
        return { id: create.threadId };
      },
    },
    zaloDeskMessage: {
      findUnique: async ({ where }) => {
        const row = stored.get(where.zaloMsgId);
        return row && { ...row, conversation: { accountId: id, threadId: row.conversationId } };
      },
      findFirst: async ({ where }) => {
        if (where.conversation.accountId === "another") {
          assert.equal(where.conversation.threadId, "other-peer");
          scoped = true;
        }
        return null;
      },
      create: async ({ data }) => stored.set(data.zaloMsgId, data),
    },
  } });
  const history = await import("../src/lib/zalo-desk/history-sync");
  const phone = await import("../src/lib/zalo-desk/phone-sync");
  const listener = new EventEmitter();
  const keys = generateRSAKeyPair();
  const fixture = await backup(keys.publicKey);
  const calls: string[] = [];
  let fail = false;
  let groupRequests = 0;
  const msg = (msgId: string, type = ThreadType.User) => ({
    type, threadId: "thread", data: { msgId, actionId: "cursor-" + msgId, ts: Date.now(), content: msgId },
  });
  const api = {
    listener: Object.assign(listener, {
      requestOldMessages(type: ThreadType, cursor: string | null) {
        if (type === ThreadType.Group) {
          listener.emit("old_messages", ++groupRequests === 1 ? [] : [msg("group", type)], type, false);
        } else if (!cursor) listener.emit("old_messages", [msg("first")], type, true);
        else if (cursor === "cursor-first") listener.emit("old_messages", [msg("second")], type, false);
      },
    }),
    preloadConversations: async () => ({ messages: [msg("preload")] }),
    getOwnId: () => "9000001",
    getNoisedIds: async input => input,
    getAllFriends: async () => [],
    requestSyncFromPhone: async ({ tempKey }) => {
      calls.push(tempKey);
      if (fail) throw new Error("simulation");
      return keys;
    },
    cancelPullMobile: async () => {},
    getSyncData: async () => ({ success: true, stream: { stream: new Response(fixture.bytes).body } }),
  } as unknown as API;
  const phase = () => phone.phoneSyncExtras(id).phoneSyncPhase;
  const waitForPhase = async (expected: string) => {
    for (let n = 0; n < 120 && phase() !== expected; n++) await delay(50);
    assert.equal(phase(), expected);
  };
  try {
    phone.attachPhoneSyncListener(id, api, true);
    assert.equal((await phone.requestPhoneMessageSync(id, api)).reason, "not_connected");
    listener.emit("cipher_key", "ready");
    await Promise.all([history.startConnectHistoryCatchUp(id, api), waitForPhase("awaiting_confirm")]);
    assert.deepEqual(calls, [""]);
    assert.equal(account.lastCatchUpInserted, 4);
    assert.deepEqual([...stored.keys()].sort(), ["first", "group", "preload", "second"]);
    assert.equal(listener.listenerCount("old_messages"), 0);
    assert.equal((await phone.requestPhoneMessageSync(id, api, { force: true })).reason, "in_flight");
    listener.emit("sync_event", { type: SyncEventType.USER_CONFIRM, data: { public_key: "other", user_action: 0 } });
    listener.emit("sync_event", { type: SyncEventType.USER_CONFIRM, data: { public_key: keys.publicKeyBase64, user_action: 1 } });
    await waitForPhase("packaging");
    listener.emit("sync_event", { type: SyncEventType.SYNCMSG_INFO, data: {
      public_key: keys.publicKeyBase64, encrypted_key: fixture.encrypted_key, url: "https://example.invalid/fixture",
    } });
    await waitForPhase("done");
    assert.equal(stored.get("9007199254741123")?.body, "from phone");
    assert.equal(stored.get("1234567890123")?.cliMsgId, "1760000000000");
    const { upsertInboundMessage } = await import("../src/lib/zalo-desk/store");
    await upsertInboundMessage({
      accountId: "another", threadId: "other-peer", threadType: "USER",
      fromId: "other-peer", fromName: "other", title: "other", body: "another copy",
      zaloMsgId: "1234567890123", cliMsgId: "1760000000000", sentAt: new Date(),
      isSelf: false, silent: true, countAsUnread: false,
    });
    assert.ok(scoped);
    assert.equal(stored.get("1234567890123")?.body, "both IDs");
    assert.equal(stored.get(null)?.body, "another copy");
    assert.equal((await phone.requestPhoneMessageSync(id, api)).reason, "cooldown");
    fail = true;
    assert.equal((await phone.requestPhoneMessageSync(id, api, { force: true })).reason, "request_failed");
    assert.equal(phase(), "error");
    phone.cancelPhoneSync(id);
    fail = false;
    const nextListener = new EventEmitter();
    const next = { ...api, listener: nextListener } as unknown as API;
    phone.attachPhoneSyncListener(id, next, true);
    nextListener.emit("cipher_key", "ready");
    listener.emit("sync_event", { type: SyncEventType.TRANSFER_AFTER_LOGIN, data: { temp_key: "stale" } });
    nextListener.emit("sync_event", { type: SyncEventType.TRANSFER_AFTER_LOGIN, data: { temp_key: "opt-in" } });
    await waitForPhase("packaging");
    assert.deepEqual(calls, ["", "", "opt-in"]);
    const prior = history.startConnectHistoryCatchUp(id, api);
    history.cancelHistorySync(id);
    await prior;
    assert.equal(history.isHistorySyncRunning(id), false);

    // Exercise session-manager itself with the SDK network boundary replaced.
    phone.cancelPhoneSync(id);
    const sessions = await import("../src/lib/zalo-desk/session-manager");
    const { encryptSessionPayload } = await import("../src/lib/zalo-desk/crypto");
    process.env.SESSION_SECRET = randomBytes(32).toString("hex");
    const credentials = { imei: "fixture", userAgent: "fixture", cookies: [] };
    Object.assign(account, { sessionCipher: encryptSessionPayload(credentials) });
    const socket = new EventEmitter();
    const requests: ThreadType[] = [];
    const restored = {
      ...api,
      getContext: () => credentials,
      getCookie: () => ({ toJSON: () => credentials }),
      fetchAccountInfo: async () => ({}),
      preloadConversations: async () => ({ messages: [] }),
      listener: Object.assign(socket, {
        start: () => socket.emit("connected"),
        stop: () => undefined,
        requestOldMessages: (type: ThreadType) => requests.push(type),
      }),
    } as unknown as API;
    const login = Zalo.prototype.login;
    Zalo.prototype.login = async () => restored;
    try {
      assert.equal(await sessions.restoreAccount(id), true);
      assert.equal(requests.length, 0, "connected alone is too early");
      socket.emit("cipher_key", "one");
      await delay(10);
      assert.equal(requests.length, 2);
      socket.emit("disconnected", 1006, "");
      assert.equal(socket.listenerCount("old_messages"), 0);
      socket.emit("cipher_key", "two");
      await delay(10);
      assert.equal(requests.length, 4);
      socket.emit("old_messages", [msg("after-reconnect")], ThreadType.User, false);
      socket.emit("old_messages", [], ThreadType.Group, false);
      await delay(30);
      assert.ok(stored.has("after-reconnect"));
      assert.equal(account.lastCatchUpInserted, 1);
      assert.equal(calls.length, 3, "automatic reconnect must not prompt the phone");
      await sessions.disconnectAccount(id, true);
      socket.emit("cipher_key", "stale");
      assert.equal(history.isHistorySyncRunning(id), false);
    } finally {
      Zalo.prototype.login = login;
    }
    console.log("Desk reconnect, retries, pagination, phone confirmation, ZDB import and cancellation passed.");
  } finally {
    phone.cancelPhoneSync(id);
    history.cancelHistorySync(id);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
