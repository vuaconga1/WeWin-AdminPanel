// node --conditions=react-server --import tsx scripts/test-zalo-desk-reaction-ids.ts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ThreadType, type API, type Reaction } from "zca-js";

async function main() {
  const target = { conversationId: "conv", threadType: ThreadType.User, threadId: "peer", messageId: "row" };
  const row = {
    id: "row", conversationId: "conv", fromId: "peer",
    cliMsgId: "123" as string | null, zaloMsgId: null as string | null,
  };
  let duplicate = false;
  let storedQuotes: unknown[] = [];
  const db = {
    findFirst: async ({ where }) => {
      if (where.id?.not) return duplicate ? { id: "other" } : null;
      return where.id === row.id && where.conversationId === row.conversationId ? { ...row } : null;
    },
    findMany: async ({ where }) => {
      if (where.direction === "IN") {
        assert.equal(where.conversationId, row.conversationId);
        return storedQuotes;
      }
      assert.deepEqual(where.conversation, { accountId: "desk", threadId: "peer", threadType: "USER" });
      return where.cliMsgId.in.includes(row.cliMsgId) ? [{ ...row }] : [];
    },
    updateMany: async ({ where, data }) => {
      assert.equal(where.id, row.id);
      assert.equal(where.conversationId, row.conversationId);
      assert.equal(where.zaloMsgId, row.zaloMsgId);
      assert.equal(where.cliMsgId, row.cliMsgId);
      Object.assign(row, data);
      return { count: 1 };
    },
  };
  Object.assign(globalThis, { prisma: { zaloDeskMessage: db } });
  const { resolveDeskReactionIds, rememberReactionIds } = await import("../src/lib/zalo-desk/reaction-ids");
  const message = (msgId: string, cliMsgId = "123", threadId = "peer", uidFrom = "peer") => ({
    threadId, type: ThreadType.User, data: { msgId, cliMsgId, uidFrom },
  });
  const reaction = {
    threadId: "peer", isGroup: false,
    data: { msgId: "999", content: { rMsg: [{ gMsgID: "456", cMsgID: "123" }] } },
  };
  let loads = 0;
  function session(messages: unknown[], reactions: unknown[] = []) {
    const listener = Object.assign(new EventEmitter(), {
      requestOldReactions(type: ThreadType) {
        listener.emit("old_reactions", reactions, type === ThreadType.Group);
      },
    });
    return {
      listener,
      preloadConversations: async () => { loads++; return { messages }; },
      getGroupChatHistory: async (id: string) => {
        assert.equal(id, "group");
        return { groupMsgs: messages };
      },
    } as unknown as API;
  }
  const ok = { ok: true, msgId: "456", cliMsgId: "123" };
  const missing = { ok: false, code: "MISSING_ZALO_MSG_ID" };
  const api = session([message("456")]);
  assert.deepEqual(await resolveDeskReactionIds(api, { ...target, conversationId: "other" }),
    { ok: false, code: "MESSAGE_NOT_FOUND" });
  duplicate = true;
  assert.deepEqual(await resolveDeskReactionIds(api, target), missing);
  duplicate = false;
  assert.equal(loads, 0);
  assert.deepEqual(await resolveDeskReactionIds(api, target), ok);
  assert.equal(row.zaloMsgId, "456");
  assert.equal(api.listener.listenerCount("old_reactions"), 0);
  assert.deepEqual(await resolveDeskReactionIds(session([]), target), ok);
  assert.equal(loads, 1, "stored pair requires no lookup");
  row.zaloMsgId = null;
  for (const invalid of [
    [message("456", "123", "other")], [message("456", "123", "peer", "other")],
    [message("456"), message("789")], [message("9007199254740993")], [message("456", "124")],
  ]) {
    assert.deepEqual(await resolveDeskReactionIds(session(invalid), target), missing);
    assert.equal(row.zaloMsgId, null);
  }
  const old = { ...reaction, data: { content: JSON.stringify(reaction.data.content) } };
  assert.deepEqual(await resolveDeskReactionIds(session([], [old]), target), ok);
  row.zaloMsgId = null;
  await rememberReactionIds("desk", reaction as Reaction);
  assert.equal(row.zaloMsgId, "456", "use target IDs, not the reaction's own ID");
  row.zaloMsgId = null;
  const quote = { ...message("789", "456"), data: { quote: { globalMsgId: 456, cliMsgId: 123, ownerId: "peer" } } };
  assert.deepEqual(await resolveDeskReactionIds(session([quote]), target), ok);
  row.zaloMsgId = null;
  row.cliMsgId = "123";
  const history = session([]);
  const cursors: unknown[] = [];
  Object.assign(history.listener, {
    requestOldMessages(type: ThreadType, cursor: string | null) {
      cursors.push(cursor);
      history.listener.emit("old_messages", cursor ? [message("456")] : [message("987", "555")], type, !cursor);
    },
  });
  assert.deepEqual(await resolveDeskReactionIds(history, target), ok);
  assert.deepEqual(cursors, [null, "987"]);
  assert.equal(history.listener.listenerCount("old_messages"), 0);
  row.zaloMsgId = null;
  storedQuotes = [{ meta: { quote: { body: "test", fromId: "peer", zaloMsgId: "456", cliMsgId: "123" } } }];
  assert.deepEqual(await resolveDeskReactionIds(session([]), target), ok);
  storedQuotes = [];
  row.cliMsgId = "bak:placeholder";
  const group = { ...message("456", "123", "group"), type: ThreadType.Group };
  assert.deepEqual(await resolveDeskReactionIds(session([group]), {
    ...target, threadType: ThreadType.Group, threadId: "group",
  }), ok);
  assert.equal(row.cliMsgId, "123");
  console.log("Desk reaction ID recovery, isolation, ambiguity and precision checks passed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
