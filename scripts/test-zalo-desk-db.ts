// Run only against an isolated migrated PostgreSQL database ending in _desk_test.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { loadDeskMessageOperators, updateDeskOperatorProfile } from "../src/lib/zalo-desk/operator-profile";
import { collapseDuplicateGroupTitles } from "../src/lib/zalo-desk/profile";
import { upsertInboundMessage, recordOutboundMessage, purgeAccountDeskData, toConversationDto, toMessageDto } from "../src/lib/zalo-desk/store";

async function main() {
  const [{ name }] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  assert.match(name, /_desk_test(_\d+)?$/, "use a dedicated test database");
  const ids = [randomUUID(), randomUUID()];
  const [a, b] = ids;
  const [staffA, staffB] = [randomUUID(), randomUUID()];
  await prisma.zaloDeskAccount.createMany({
    data: ids.map(id => ({ id, label: "fixture", phoneSyncFromSeqId: 42n })),
  });
  try {
    await prisma.adminUser.createMany({ data: [staffA, staffB].map((id, index) => ({
      id, email: `${id}@example.test`, username: id, fullName: `Nhân viên ${index + 1}`, passwordHash: "fixture",
    })) });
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
    const out = { conversationId: conv.id, body: "outgoing", fromId: "me", fromName: "Nhân viên 1",
      sentByUserId: staffA, zaloMsgId: "1002", sentAt: now };
    await upsertInboundMessage({ ...msg, ...out, fromName: "Zalo", isSelf: true });
    const echo = await prisma.zaloDeskMessage.findFirstOrThrow({ where: { conversationId: conv.id, zaloMsgId: out.zaloMsgId } });
    assert.equal(toMessageDto(echo).operator, undefined);
    const sent = await Promise.all([recordOutboundMessage(out), recordOutboundMessage(out)]);
    assert.equal(sent[0].message.id, echo.id);
    assert.equal(sent[0].message.operator?.name, out.fromName);
    assert.deepEqual(sent[0].message.operator, sent[1].message.operator);
    const stored = await prisma.zaloDeskMessage.findUniqueOrThrow({ where: { id: echo.id } });
    assert.deepEqual(toMessageDto(stored).operator, sent[0].message.operator);
    await updateDeskOperatorProfile(staffA, { nickname: "Tư vấn A", color: "teal" });
    await updateDeskOperatorProfile(staffB, { nickname: "Tư vấn B", color: "teal" });
    const otherStaff = await recordOutboundMessage({ ...out, sentByUserId: staffB, fromName: "Nhân viên 2", zaloMsgId: "1005" });
    const operators = await loadDeskMessageOperators([stored, { ...stored, sentByUserId: staffB }]);
    assert.deepEqual(toMessageDto(stored, operators.get(staffA)).operator, { id: staffA, name: "Tư vấn A", color: "teal" });
    assert.deepEqual(otherStaff.message.operator, { id: staffB, name: "Tư vấn B", color: "teal" });
    assert.equal(toMessageDto(echo, operators.get(staffA)).operator, undefined);
    await updateDeskOperatorProfile(staffA, { nickname: null, color: null });
    const restored = await loadDeskMessageOperators([stored]);
    assert.deepEqual(toMessageDto(stored, restored.get(staffA)).operator, sent[0].message.operator);

    const dm = { ...msg, threadId: "peer", threadType: "USER" as const, fromId: "peer", zaloMsgId: "2001" };
    await upsertInboundMessage({ ...dm, title: "Tên Zalo" });
    const dmKey = { accountId_threadId: { accountId: a, threadId: dm.threadId } };
    await prisma.zaloDeskConversation.update({ where: dmKey, data: { nickname: "Tên gợi nhớ" } });
    await upsertInboundMessage({ ...dm, title: "Tên Zalo mới", sentAt: new Date(Date.now() + 100), zaloMsgId: "2002" });
    const named = await prisma.zaloDeskConversation.findUniqueOrThrow({ where: dmKey });
    assert.equal(named.title, "Tên Zalo mới");
    assert.equal(toConversationDto(named).title, "Tên gợi nhớ");
    const clearedNickname = await prisma.zaloDeskConversation.update({ where: dmKey, data: { nickname: null } });
    assert.equal(toConversationDto(clearedNickname).title, "Tên Zalo mới");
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
    assert.equal(await prisma.zaloDeskMessage.count({ where: { conversationId: conv.id } }), 5);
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
    await prisma.adminUser.deleteMany({ where: { id: { in: [staffA, staffB] } } });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
