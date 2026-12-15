// Run with node --conditions=react-server --import tsx scripts/test-zalo-desk-chat.ts
import assert from "node:assert/strict";
import { parseDeskMessageContent } from "../src/lib/zalo-desk/media-parse";
import { editMentions, readableName, splitMentions } from "../src/lib/zalo-desk/mentions";
import { isDeskSessionExpired } from "../src/lib/zalo-desk/session-error";
import { sendTextBodySchema } from "../src/lib/zalo-desk/schemas";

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
console.log("Zalo Desk chat checks passed");
