// Run only against an isolated migrated PostgreSQL database ending in _desk_test.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { collapseDuplicateGroupTitles } from "../src/lib/zalo-desk/profile";
import { upsertInboundMessage, recordOutboundMessage, purgeAccountDeskData } from "../src/lib/zalo-desk/store";

async function main() {
  const [{ name }] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  assert.match(name, /_desk_test(_\d+)?$/, "use a dedicated test database");
  const ids = [randomUUID(), randomUUID()];
  const [a, b] = ids;
  await prisma.zaloDeskAccount.createMany({
    data: ids.map(id => ({ id, label: "fixture", phoneSyncFromSeqId: 42n })),
  });
  try {
    const msg = {
      accountId: a, threadId: "group1", threadType: "GROUP" as const, title: "shared",
      fromId: "author", fromName: "author", body: "recent", silent: true, isSelf: false,
      sentAt: new Date(), zaloMsgId: "1001",
    };
    const results = await Promise.all(Array.from({ length: 5 }, () => upsertInboundMessage(msg)));
    assert.equal(results.filter(x => x === "inserted").length, 1);
    assert.equal(await upsertInboundMessage({ ...msg, accountId: b, body: "second nick" }), "inserted");
    const conv = await prisma.zaloDeskConversation.findUniqueOrThrow({
      where: { accountId_threadId: { accountId: a, threadId: msg.threadId } },
      select: { id: true, unreadCount: true },
    });
    assert.equal(conv.unreadCount, 1);
    const now = new Date();
    const out = { conversationId: conv.id, body: "outgoing", fromId: "me", fromName: "me", zaloMsgId: "1002", sentAt: now };
    await Promise.all([recordOutboundMessage(out), recordOutboundMessage(out)]);
    await upsertInboundMessage({ ...msg, sentAt: new Date(10), body: "old", countAsUnread: false, zaloMsgId: "1003" });
    const updated = await prisma.zaloDeskConversation.findUniqueOrThrow({
      where: { id: conv.id }, select: { unreadCount: true, lastPreview: true },
    });
    assert.deepEqual(updated, { unreadCount: 1, lastPreview: "outgoing" });
    const sibling = await prisma.zaloDeskConversation.create({
      data: { accountId: a, threadId: "group2", threadType: "GROUP", title: "shared",
        lastMessageAt: new Date(1), lastPreview: "old" }, select: { id: true },
    });
    await prisma.zaloDeskMessage.createMany({ data: ["1001", "1004"].map(zaloMsgId => ({
      conversationId: sibling.id, zaloMsgId, fromId: "author", fromName: "author",
      body: "old", direction: "IN" as const, sentAt: new Date(1),
    })) });
    assert.equal(await collapseDuplicateGroupTitles(a), 1);
    assert.equal(await prisma.zaloDeskMessage.count({ where: { conversationId: conv.id } }), 4);
    await purgeAccountDeskData(a);
    const cleared = await prisma.zaloDeskAccount.findUniqueOrThrow({
      where: { id: a }, select: { phoneSyncFromSeqId: true },
    });
    assert.equal(cleared.phoneSyncFromSeqId, null);
    const other = await prisma.zaloDeskMessage.findMany({
      where: { conversation: { accountId: b } }, select: { body: true, zaloMsgId: true },
    });
    assert.deepEqual(other, [{ body: "second nick", zaloMsgId: "1001" }]);
    console.log("PostgreSQL scoped IDs, concurrent writes, unread counts, merge and nick reset passed.");
  } finally {
    await prisma.zaloDeskAccount.deleteMany({ where: { id: { in: ids } } });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
