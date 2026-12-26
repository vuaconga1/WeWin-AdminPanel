// Run with node --conditions=react-server --import tsx scripts/test-zalo-desk-chat.ts
import assert from "node:assert/strict";
import { parseDeskMessageContent } from "../src/lib/zalo-desk/media-parse";
import { deskFriendNotice, formatDeskMessageBody } from "../src/lib/zalo-desk/message-body";
import { editMentions, mentionSuggestions, readableName, splitMentions } from "../src/lib/zalo-desk/mentions";
import { isDeskSessionExpired } from "../src/lib/zalo-desk/session-error";
import { conversationActionBodySchema, sendTextBodySchema, stickersQuerySchema } from "../src/lib/zalo-desk/schemas";
import { deskAction } from "../src/lib/zalo-desk/action-permission";
import {
  DESK_TEXT_CHUNK_LIMIT,
  DESK_TEXT_TOTAL_LIMIT,
  splitDeskTextMessage,
  trimDeskSendPayload,
} from "../src/lib/zalo-desk/split-text";
import { formatZaloDayLabel, zaloCalendarDayKey } from "../src/lib/zalo/day-label";
import {
  parseAllCateCategories,
  parseOwnedCategoryIds,
  parseStickerCategories,
  parseStickerDetails,
  parseStickerSuggestKeywords,
  safeStickerCatalogUrl,
} from "../src/lib/zalo-desk/sticker-catalog";
import { deskStickerKeywordCandidate } from "../src/lib/zalo-desk/sticker-suggest";
import {
  parseZaloMessageStyles,
  sliceDeskStyledText,
  trimDeskTextPayload,
} from "../src/lib/zalo-desk/text-styles";
import { parseDeskInbound } from "../src/lib/zalo-desk/media-parse";
import { parseDeskMessageMeta } from "../src/lib/zalo-desk/message-meta";

assert.equal(deskAction("setUnresolved"), "update");
const friendship = { body: "Bạn vừa kết bạn với Nhàn", direction: "IN" as const, fromName: "Thanh Nhàn Ngô", mediaType: null, mediaUrl: null };
assert.equal(deskFriendNotice(friendship, "Nhàn"), friendship.body);
assert.equal(deskFriendNotice(friendship, "Thanh Nhàn Ngô"), friendship.body);
assert.equal(deskFriendNotice({ ...friendship, body: "Bạn vừa kết bạn với Nhàn chưa?" }, "Nhàn"), null);
assert.equal(deskFriendNotice({ ...friendship, direction: "OUT" }, "Nhàn"), null);
assert.equal(deskFriendNotice({ ...friendship, recalled: true }, "Nhàn"), null);
assert.equal(deskFriendNotice({ ...friendship, meta: { quote: { body: "Tin gốc" } } }, "Nhàn"), null);
const ecard = { kind: "friend" as const, title: "đã đồng ý kết bạn", description: "" };
assert.equal(deskFriendNotice({ ...friendship, mediaType: "ecard", meta: { ecard } }, "Nhàn"), "Nhàn đã đồng ý kết bạn");
assert.equal(deskFriendNotice({ ...friendship, mediaType: "ecard", meta: { ecard: { ...ecard, stickerId: 42 } } }, "Nhàn"), null);
const roster = Array.from({ length: 20 }, (_, index) => ({
  id: String(index + 1), displayName: "Thành viên " + (index + 1), avatarUrl: null, isSelf: index === 0,
}));
assert.equal(mentionSuggestions(roster, "").filter(m => m.id !== "-1").length, 19);
assert.equal(mentionSuggestions(roster, "thanh vien 20")[0].id, "20");
for (const alias of ["all", "mọi người", "moi nguoi"]) {
  const target = mentionSuggestions(roster, alias)[0];
  assert.equal(target.id, "-1");
  const label = "@" + target.displayName;
  const payload = trimDeskSendPayload("  🙂 " + label + " ", [], [{ uid: target.id, pos: 5, len: label.length }]);
  assert.equal(payload.mentions[0].pos, 3);
  assert.ok(sendTextBodySchema.safeParse(payload).success);
}
assert.equal(sendTextBodySchema.safeParse({ text: "@An", mentions: [{ uid: "-1", pos: 0, len: 3 }] }).success, false);
for (const unresolved of [true, false]) {
  const action = { action: "setUnresolved", unresolved };
  assert.deepEqual(conversationActionBodySchema.parse(action), action);
}
for (const unresolved of ["false", 1, null, undefined]) {
  assert.equal(conversationActionBodySchema.safeParse({ action: "setUnresolved", unresolved }).success, false);
}

assert.equal(formatDeskMessageBody("1:7", "phone-sync").display, "Cuộc gọi Zalo · 1:07");
assert.equal(formatDeskMessageBody("0:19", "phone-sync").display, "Cuộc gọi Zalo · 0:19");
assert.equal(formatDeskMessageBody("Cuộc gọi video · 2:15").call?.durationSec, 135);
assert.equal(formatDeskMessageBody("Cuộc gọi nhỡ").call?.kind, "missed");
assert.equal(formatDeskMessageBody("1:7").call, null);
for (const body of ["10:14", "0:60", "Tỉ số 1:7"]) {
  assert.equal(formatDeskMessageBody(body, "phone-sync").call, null);
}

for (const content of [
  25594, "25594", "10601,25594", ["10601,25594"], [10601, 25594],
  { sticker_id: 25594 }, { params: '{"stickerId":25594}' },
  "[^10601,25594^]", "^10601,25594^",
  { title: "", href: "", thumb: "", params: "[^10601,25594^]", type: "" },
]) {
  const parsed = parseDeskMessageContent({ msgType: "chat.sticker", content });
  assert.equal(parsed.stickerId, 25594);
  assert.match(parsed.mediaUrl ?? "", /eid=25594/);
}
assert.equal(parseDeskMessageContent({ content: "[^10601,25594^]" }).stickerId, 25594);
assert.equal(parseDeskMessageContent({
  msgType: "chat.sticker", content: "\u0001[^10601,25594^]\u0002",
}).stickerId, 25594);
const stickerUrl = "https://example.org/25594.webp";
assert.equal(parseDeskMessageContent({
  msgType: "chat.sticker", content: { stickerWebpUrl: stickerUrl },
}).mediaUrl, stickerUrl);
assert.equal(parseDeskMessageContent({ content: "25594" }).mediaType, undefined);
assert.equal(readableName("1234567890123456789"), "");
assert.deepEqual(
  splitMentions("a@An.vn @An Nguyễn, @Tân (IT)!", ["An", "An Nguyễn", "Tân (IT)"]),
  ["a@An.vn ", "@An Nguyễn", ", ", "@Tân (IT)", "!"],
);
const span = { uid: "1234567890123456789", pos: 0, len: 3 };
const mentions = editMentions("@An", "🙂 @An", [span]);
assert.deepEqual(mentions, [{ ...span, pos: 3 }]);
assert.deepEqual(editMentions("🙂 @An", "🙂 @Ân", mentions), []);
assert.ok(sendTextBodySchema.safeParse({ text: "🙂 @An", mentions }).success);
for (const invalid of [[span, span], [{ ...span, uid: "-1" }], [{ ...span, len: 8 }]]) {
  assert.equal(sendTextBodySchema.safeParse({ text: "@An", mentions: invalid }).success, false);
}
assert.ok(isDeskSessionExpired(new Error("zpw_sek bị thiếu hoặc không đúng")));
assert.ok(isDeskSessionExpired(Object.assign(new Error(), { name: "ZcaApiError", code: 600 })));
assert.ok(!isDeskSessionExpired(Object.assign(new Error("Timeout"), { code: 600 })));
assert.ok(!isDeskSessionExpired(new Error("WS closed (1006)")));

const now = new Date(2026, 11, 16, 12, 0, 0);
assert.equal(formatZaloDayLabel(new Date(2026, 11, 16, 9).toISOString(), now), "Hôm nay");
assert.equal(formatZaloDayLabel(new Date(2026, 11, 15, 23).toISOString(), now), "Hôm qua");
assert.equal(formatZaloDayLabel(new Date(2026, 10, 15, 8).toISOString(), now), "15/11/2026");
assert.equal(
  zaloCalendarDayKey(new Date(2026, 10, 15, 1).toISOString()),
  zaloCalendarDayKey(new Date(2026, 10, 15, 23).toISOString()),
);
assert.equal(
  formatZaloDayLabel("2026-11-15T02:00:00.000Z", new Date("2026-12-16T05:00:00.000Z"), "Asia/Bangkok"),
  "15/11/2026",
);
assert.equal(
  formatZaloDayLabel("2026-11-15T17:30:00.000Z", new Date("2026-11-16T05:00:00.000Z"), "Asia/Bangkok"),
  "Hôm nay",
);

const categories = parseStickerCategories({
  cate_list: [{ cate_id: 10601, cate_name: "Hello", icon_url: "https://zalo.me/a.png", total_image: 8 }],
});
assert.equal(categories[0]?.id, 10601);
assert.equal(categories[0]?.name, "Hello");
assert.equal(categories[0]?.total, 8);
assert.deepEqual(parseOwnedCategoryIds({ list: [10601, { cateId: 12 }, { cateId: 10601 }] }), [10601, 12]);
assert.deepEqual(parseOwnedCategoryIds({ sticker_cates: [12057, 12003, 0] }), [12057, 12003]);
assert.deepEqual(
  parseStickerCategories({ data: [], exCateIds: [10792, 10838] }).map((row) => row.id),
  [10792, 10838],
);
const stickers = parseStickerDetails(
  [{ id: 25594, cate_id: 10601, type: 7, sticker_webp_url: "https://zalo.me/25594.webp" }],
  10601,
);
assert.equal(stickers[0]?.thumbUrl, "https://zalo.me/25594.webp");
assert.equal(stickers[0]?.cateId, 10601);
assert.match(parseStickerDetails([25594], 3)[0]?.thumbUrl ?? "", /eid=25594/);
assert.equal(stickersQuerySchema.safeParse({}).success, true);
assert.equal(stickersQuerySchema.safeParse({ cateId: 10601 }).success, true);
assert.equal(stickersQuerySchema.safeParse({ q: "" }).success, false);
assert.equal(stickersQuerySchema.safeParse({ keywords: "1" }).success, true);

assert.equal(
  safeStickerCatalogUrl("http://zalo-api.zadn.vn/api/emoticon/pcweb/getAllCate?cs=abc"),
  "https://zalo-api.zadn.vn/api/emoticon/pcweb/getAllCate?cs=abc",
);
assert.equal(safeStickerCatalogUrl("https://evil.example/api/emoticon/pcweb/getAllCate"), null);
assert.deepEqual(
  parseAllCateCategories(
    [
      { id: 10111, name: "Ninja Bear 2", iconUrl: "https://zalo.me/a.png", is_hidden: 0, status: 0 },
      { id: 12057, name: "Hidden owned", iconUrl: "https://zalo.me/b.png", is_hidden: 5, status: 0 },
      { id: 9, name: "Gone", iconUrl: "https://zalo.me/c.png", is_hidden: 0, status: 2 },
    ],
    [12057],
  ).map((row) => row.id),
  [10111, 12057],
);
assert.deepEqual(parseStickerSuggestKeywords({ keywords: ["huhu", "Hello", "huhu"] }), ["huhu", "Hello"]);
assert.equal(deskStickerKeywordCandidate("huhu", ["huhu", "hello"]), "huhu");
assert.equal(deskStickerKeywordCandidate("xin chào huhu", ["huhu"]), "huhu");
assert.equal(deskStickerKeywordCandidate("huhu bạn ơi hôm nay thế nào", ["huhu"]), null);
assert.equal(deskStickerKeywordCandidate("fdfd", ["huhu", "hello"]), null);
assert.equal(deskStickerKeywordCandidate("huhu", []), "huhu");
assert.equal(deskStickerKeywordCandidate("xin chao", []), null);

const styled = trimDeskTextPayload("  Hi  ", [{ start: 2, len: 2, st: "b" }]);
assert.equal(styled.text, "Hi");
assert.deepEqual(styled.styles, [{ start: 0, len: 2, st: "b" }]);
assert.equal(sliceDeskStyledText("Hi", [{ start: 0, len: 2, st: "i" }])[0]?.styles[0]?.st, "i");
assert.deepEqual(
  parseZaloMessageStyles(
    { propertyExt: { ext: JSON.stringify({ styles: [{ start: 0, len: 2, st: "b" }], ver: 0 }) } },
    2,
  ),
  [{ start: 0, len: 2, st: "b" }],
);
assert.deepEqual(
  parseDeskInbound({
    msgType: "webchat",
    content: "Hi",
    propertyExt: { ext: '{"styles":[{"start":0,"len":2,"st":"u"}],"ver":0}' },
  }).meta?.styles,
  [{ start: 0, len: 2, st: "u" }],
);
assert.deepEqual(parseDeskMessageMeta({ styles: [{ start: 0, len: 1, st: "b" }] })?.styles, [
  { start: 0, len: 1, st: "b" },
]);
assert.ok(sendTextBodySchema.safeParse({ text: "Hi", styles: [{ start: 0, len: 2, st: "b" }] }).success);
assert.equal(
  sendTextBodySchema.safeParse({ text: "Hi", styles: [{ start: 0, len: 3, st: "b" }] }).success,
  false,
);
assert.equal(
  sendTextBodySchema.safeParse({ text: "Hi", styles: [{ start: 0, len: 2, st: "blink" }] }).success,
  false,
);

const longPlain = "d".repeat(DESK_TEXT_CHUNK_LIMIT + 25);
const plainChunks = splitDeskTextMessage(longPlain);
assert.equal(plainChunks.length, 2);
assert.equal(plainChunks.map((chunk) => chunk.text).join(""), longPlain);
assert.ok(plainChunks.every((chunk) => chunk.text.length <= DESK_TEXT_CHUNK_LIMIT));

const paragraph = `${"a".repeat(2200)}\n\n${"b".repeat(2200)}`;
const paragraphChunks = splitDeskTextMessage(paragraph);
assert.equal(paragraphChunks.length, 2);
assert.equal(paragraphChunks[0]?.text.endsWith("\n\n"), true);
assert.equal(paragraphChunks.map((chunk) => chunk.text).join(""), paragraph);

const styledChunks = splitDeskTextMessage("d".repeat(DESK_TEXT_CHUNK_LIMIT + 10), [
  { start: 10, len: DESK_TEXT_CHUNK_LIMIT + 10 - 10, st: "b" },
]);
assert.equal(styledChunks[0]?.styles[0]?.start, 10);
assert.equal(styledChunks[0]?.styles[0]?.len, DESK_TEXT_CHUNK_LIMIT - 10);
assert.equal(styledChunks[1]?.styles[0]?.start, 0);
assert.equal(styledChunks[1]?.styles[0]?.len, 10);

const mentionText = `${"x".repeat(DESK_TEXT_CHUNK_LIMIT - 2)}@An${"y".repeat(20)}`;
const mentionChunks = splitDeskTextMessage(mentionText, [], [
  { uid: "123", pos: DESK_TEXT_CHUNK_LIMIT - 2, len: 3 },
]);
assert.equal(mentionChunks[0]?.text.endsWith("x"), true);
assert.deepEqual(mentionChunks[1]?.mentions, [{ uid: "123", pos: 0, len: 3 }]);
assert.equal(mentionChunks.map((chunk) => chunk.text).join(""), mentionText);

const prepared = trimDeskSendPayload("  @An xin chào  ", [], [{ uid: "123", pos: 2, len: 3 }]);
assert.equal(prepared.text, "@An xin chào");
assert.deepEqual(prepared.mentions, [{ uid: "123", pos: 0, len: 3 }]);

assert.equal(sendTextBodySchema.safeParse({ text: "d".repeat(5000) }).success, true);
assert.equal(sendTextBodySchema.safeParse({ text: "d".repeat(DESK_TEXT_TOTAL_LIMIT + 1) }).success, false);
assert.throws(() => splitDeskTextMessage("d".repeat(DESK_TEXT_TOTAL_LIMIT + 1)), /TEXT_TOO_LONG/);

console.log("Zalo Desk chat checks passed");
