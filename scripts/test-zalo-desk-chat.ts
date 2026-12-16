// Run with node --conditions=react-server --import tsx scripts/test-zalo-desk-chat.ts
import assert from "node:assert/strict";
import { parseDeskMessageContent } from "../src/lib/zalo-desk/media-parse";
import { formatDeskMessageBody } from "../src/lib/zalo-desk/message-body";
import { editMentions, readableName, splitMentions } from "../src/lib/zalo-desk/mentions";
import { isDeskSessionExpired } from "../src/lib/zalo-desk/session-error";
import { sendTextBodySchema, stickersQuerySchema } from "../src/lib/zalo-desk/schemas";
import { formatZaloDayLabel, zaloCalendarDayKey } from "../src/lib/zalo/day-label";
import {
  parseOwnedCategoryIds,
  parseStickerCategories,
  parseStickerDetails,
} from "../src/lib/zalo-desk/sticker-catalog";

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
]) {
  const parsed = parseDeskMessageContent({ msgType: "chat.sticker", content });
  assert.equal(parsed.stickerId, 25594);
  assert.match(parsed.mediaUrl ?? "", /eid=25594/);
}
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

console.log("Zalo Desk chat checks passed");
