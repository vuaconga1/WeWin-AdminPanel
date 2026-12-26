// Run only against an isolated migrated PostgreSQL database ending in _desk_test.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { loadDeskMessageOperators, updateDeskOperatorProfile } from "../src/lib/zalo-desk/operator-profile";
import { collapseDuplicateGroupTitles } from "../src/lib/zalo-desk/profile";
import { deskConversationSnippet } from "../src/lib/zalo-desk/message-body";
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
    const unread = async (id: string) => (await prisma.zaloDeskConversation.findUniqueOrThrow({
      where: { id }, select: { unreadCount: true },
    })).unreadCount;
    assert.equal(await unread(conv.id), 0, "self message from another device clears unread");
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
    assert.equal(await unread(named.id), 2);
    const reply = { ...out, conversationId: named.id, sentAt: new Date(named.lastMessageAt.getTime() + 100) };
    assert.equal((await recordOutboundMessage(reply)).conversation.unread, 0);
    await upsertInboundMessage({ ...dm, zaloMsgId: "2003", sentAt: new Date(reply.sentAt.getTime() - 1) });
    assert.equal(await unread(named.id), 0, "delayed incoming message before reply stays read");
    await upsertInboundMessage({ ...dm, zaloMsgId: "2004", sentAt: new Date(reply.sentAt.getTime() + 100), body: "new reply" });
    const replay = await recordOutboundMessage({ ...reply, sentAt: new Date(reply.sentAt.getTime() + 200) });
    assert.equal(replay.conversation.unread, 1, "old send acknowledgement preserves new unread");
    assert.equal(replay.conversation.preview, "new reply");
    await upsertInboundMessage({ ...dm, isSelf: true, countAsUnread: false, zaloMsgId: "2005", sentAt: new Date(reply.sentAt.getTime() + 300) });
    assert.equal(await unread(named.id), 0, "latest self message in phone history clears unread");
    await Promise.all([500, 400].map(offset => upsertInboundMessage({
      ...dm, zaloMsgId: String(offset), sentAt: new Date(reply.sentAt.getTime() + offset),
    })));
    assert.equal(await unread(named.id), 2, "both concurrent incoming messages count");
    await upsertInboundMessage({ ...dm, isSelf: true, zaloMsgId: "500", sentAt: new Date(reply.sentAt.getTime() + 500) });
    assert.equal(await unread(named.id), 0, "corrected self echo clears the badge");
    await upsertInboundMessage({ ...msg, sentAt: new Date(10), body: "old", countAsUnread: false, zaloMsgId: "1003" });
    const updated = await prisma.zaloDeskConversation.findUniqueOrThrow({
      where: { id: conv.id }, select: { unreadCount: true, lastPreview: true },
    });
    assert.deepEqual(updated, { unreadCount: 0, lastPreview: "outgoing" });
    const sibling = await prisma.zaloDeskConversation.create({
      data: { accountId: a, threadId: "group2", threadType: "GROUP", title: "shared",
        lastMessageAt: new Date(1), lastPreview: "old", unreadCount: 1 }, select: { id: true },
    });
    await prisma.zaloDeskMessage.createMany({ data: ["1001", "1004"].map(zaloMsgId => ({
      conversationId: sibling.id, zaloMsgId, fromId: "author", fromName: "author",
      body: "old", direction: "IN" as const, sentAt: new Date(1),
    })) });
    assert.equal(await collapseDuplicateGroupTitles(a), 1);
    assert.equal(await unread(conv.id), 0, "merging older messages does not reintroduce a badge");
    assert.equal(await prisma.zaloDeskMessage.count({ where: { conversationId: conv.id } }), 5);
    await upsertInboundMessage({ ...msg, zaloMsgId: "card1", body: "Danh thiếp", isSelf: true });
    const card = await recordOutboundMessage({ ...out, zaloMsgId: "card1", body: "Liên hệ", mediaType: "contact",
      meta: { contact: { uid: "201", name: "Liên hệ" } } });
    assert.equal(card.message.meta?.contact?.uid, "201");
    assert.equal(card.message.meta?.contact?.phone, undefined);
    assert.equal(card.message.operator?.name, out.fromName);
    assert.equal(await prisma.zaloDeskMessage.count({ where: { conversationId: conv.id, zaloMsgId: "card1" } }), 1);
    const listPreview = async () => {
      const row = toConversationDto(await prisma.zaloDeskConversation.findUniqueOrThrow({ where: { id: conv.id } }));
      return deskConversationSnippet(row.preview, row.previewAuthor);
    };
    const photo = { ...msg, sentAt: new Date(now.getTime() + 1000), zaloMsgId: "photo",
      fromName: "Truc", mediaType: "image", body: "[Image]" };
    await upsertInboundMessage(photo);
    assert.equal(await listPreview(), "Truc đã gửi hình ảnh");
    await upsertInboundMessage({ ...photo, sentAt: now, fromName: "An", zaloMsgId: "older", countAsUnread: false });
    assert.equal(await listPreview(), "Truc đã gửi hình ảnh", "older history must not replace the preview sender");
    const video = await recordOutboundMessage({ ...out, sentAt: new Date(now.getTime() + 2000),
      zaloMsgId: "video", mediaType: "video", body: "[Video]" });
    assert.equal(deskConversationSnippet(video.conversation.preview, video.conversation.previewAuthor), "Bạn đã gửi video");
    assert.equal(await listPreview(), "Bạn đã gửi video");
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
