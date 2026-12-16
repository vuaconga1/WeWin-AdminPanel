// node --conditions=react-server --import tsx scripts/test-zalo-desk-media.ts
import assert from "node:assert/strict";
import type { API } from "zca-js";
import { parseBackupMedia } from "../src/lib/zalo-desk/backup-media";
import { enrichParsedLink } from "../src/lib/zalo-desk/link-preview";
import { parseDeskMessageContent } from "../src/lib/zalo-desk/media-parse";
import { formatDeskMessageBody, splitDeskFileBody } from "../src/lib/zalo-desk/message-body";
import { findStoreAttachment, groupAttachments, normalizeStoreItem, storePatch } from "../src/lib/zalo-desk/media-store";
import { zaloBrowserPhotoUrl } from "../src/lib/zalo-desk/photo-url";

const image = "https://example.org/original.jpg";
const thumb = "https://example.org/thumb.jpeg";
const video = "https://example.org/movie.mp4";
const file = "https://example.org/notes.pdf";
const link = "https://example.org/docs?a=1";
const caption = "Chú thích ảnh.\n\nDòng tiếp theo.";
const expected = { body: caption, mediaUrl: image, mediaType: "image" };
assert.deepEqual(parseBackupMedia(4, caption, [JSON.stringify({ thumb, params: JSON.stringify({ hdUrl: image }) })], {}), expected);
assert.deepEqual(parseDeskMessageContent({
  msgType: "chat.photo", content: { title: caption, thumb, params: JSON.stringify({ rawUrl: image }) },
}), expected);
assert.equal(formatDeskMessageBody(caption).display, caption);
assert.equal(parseBackupMedia(0, "Văn bản", [], {}).body, "Văn bản");
assert.equal(parseBackupMedia(0, link, [], {}).body, link);
assert.equal(parseBackupMedia(4, caption, ["\u0001\u0002" + image + "\u0003"], {}).mediaUrl, image);
assert.deepEqual(parseBackupMedia(4, caption, [JSON.stringify({ videoUrl: video, thumb })], {}), {
  body: caption, mediaUrl: video, mediaType: "video",
});
assert.equal(parseBackupMedia(36, '["100,25594"]', [], {}).stickerId, 25594);
assert.equal(parseDeskMessageContent({ msgType: "chat.video.msg", content: { thumb } }).mediaUrl, undefined);
assert.deepEqual(parseDeskMessageContent({ msgType: "share.file", content: {
  thumb, params: JSON.stringify({ fileUrl: file, fileName: "Bài tập.pdf" }),
} }), { body: "Bài tập.pdf", mediaType: "file", mediaUrl: file });
assert.deepEqual(parseBackupMedia(22, "", [], { fileName: "Bài tập.pdf", url: file }),
  { body: "Bài tập.pdf", mediaType: "file", mediaUrl: file });
assert.deepEqual(parseDeskMessageContent({ msgType: "chat.link", content: {
  title: "Tài liệu", href: link, thumb, msg: "Đọc giúp mình",
} }), { body: "Đọc giúp mình\n" + link + "\nTài liệu", mediaUrl: link, mediaType: "link", thumbUrl: thumb });
assert.equal(parseDeskMessageContent({
  msgType: "chat.photo",
  content: { href: image + "1e" + image },
}).mediaUrl, image);
assert.equal(parseDeskMessageContent({
  msgType: "chat.photo",
  content: { href: "https://video-stal-29.dlmd.me/gr/abc/file1a" + image },
}).mediaUrl, image);
assert.equal(parseDeskMessageContent({
  content: `{"href":"${link}","thumb":"${thumb}"`,
}).mediaType, "link");
assert.equal(parseBackupMedia(38, link, [], {}).mediaUrl, link);

// A webchat or link envelope may carry an actual image alongside the text.
assert.deepEqual(parseDeskMessageContent({
  msgType: "webchat",
  content: { msg: caption, attachments: JSON.stringify([
    { type: "image/jpeg", hd_url: image, thumb_url: thumb },
  ]) },
}), expected);
assert.deepEqual(parseDeskMessageContent({
  msgType: "chat.link",
  content: { href: link, msg: caption, title: "Tài liệu", attachment: { imageUrl: image } },
}), { ...expected, body: caption + "\n" + link });
assert.deepEqual(parseBackupMedia(4, caption + " " + link, [
  JSON.stringify({ photo: { image_url: image }, params: { title: "Original" } }),
], {}), { ...expected, body: caption + " " + link });
assert.equal(parseBackupMedia(4, caption + " " + link, [], {}).mediaUrl, undefined);

assert.equal(parseDeskMessageContent({
  msgType: "chat.link",
  content: { href: link, title: "Trang web", media: [{ imageUrl: image }] },
}).mediaType, "link");

const namedFile = parseDeskMessageContent({
  msgType: "share.file", content: { fileName: "Hướng dẫn.pdf", fileUrl: file, caption },
});
assert.deepEqual(splitDeskFileBody(namedFile.body), { name: "Hướng dẫn.pdf", caption });
assert.deepEqual(splitDeskFileBody("Tệp cũ.pdf"), { name: "Tệp cũ.pdf", caption: "" });

const sentAt = new Date();
const raw = { id: "11", type: "photo", client_msg_id: "1234567890123", src_url: image,
  owner_id: "314", created_time: sentAt.getTime(), title: caption };
const item = normalizeStoreItem(raw, "media");
const jxl = "https://example.com/photo.jxl?token=1";
assert.equal(normalizeStoreItem({ ...raw, sub_type: 2, src_url: jxl }, "media").mediaType, "image");
assert.equal(normalizeStoreItem({ ...raw, src_url: jxl, videoUrl: video }, "media").url, video);
assert.equal(parseBackupMedia(0, caption, [JSON.stringify({ href: jxl })], {}).mediaType, "image");
assert.equal(parseDeskMessageContent({ content: { attachment: { url: jxl } } }).mediaType, "image");
assert.equal(
  zaloBrowserPhotoUrl("https://photo-stal-23.zdn.vn/no/jxl/abc/file.jxl?x=1"),
  "https://photo-stal-23.zdn.vn/no/jpg/abc/file.jpg?x=1",
);
assert.equal(
  zaloBrowserPhotoUrl("https://photo-stal-9.zadn.vn/gr/jxl/abc/file.jxl"),
  "https://photo-stal-9.zadn.vn/gr/jpg/abc/file.jpg",
);
assert.equal(zaloBrowserPhotoUrl(jxl), null);
assert.equal(zaloBrowserPhotoUrl("https://photo-stal-3.zdn.vn/no/abc/file.jpg"), null);
const row = { cliMsgId: raw.client_msg_id, zaloMsgId: null, fromId: "314", body: "[Video]",
  sentAt, mediaType: "video", mediaUrl: null };
assert.equal(findStoreAttachment(row, [item]), item);
assert.deepEqual(storePatch(row, item), expected);
assert.equal(findStoreAttachment(row, [{ ...item, clientId: "999" }]), null);
assert.equal(findStoreAttachment(row, [item, item]), null);
assert.equal(findStoreAttachment(row, [{ ...item, clientId: null, owner: "515" }]), null);
assert.equal(normalizeStoreItem({ ...raw, src_url: "javascript:void(0)", thumb_url: thumb }, "link").url, null);
assert.equal(normalizeStoreItem({ ...raw, src_url: "", thumb_url: thumb }, "file").url, null);

async function checkPages() {
  let requests = 0;
  const api = { getConversationMedia: async ({ mediaType, lastId }: { mediaType: string; lastId?: string }) => {
    requests++;
    if (mediaType === "link") throw new Error("offline");
    if (mediaType === "file") return { items: [] };
    return lastId ? { items: [{ ...raw, group_id: "999" }] } :
      { items: [raw], has_more: 1, last_id: "2" };
  } } as unknown as API;
  const [first, second] = await Promise.all([groupAttachments(api, "314", new Date(0)), groupAttachments(api, "314")]);
  assert.equal(requests, 4);
  assert.deepEqual(first, [item]);
  assert.deepEqual(first, second);
}
void checkPages().then(async () => {
  const previewApi = { parseLink: async () => ({ data: {
    href: link, title: "WEWIN MANAGEMENT", desc: "", thumb, src: "docs.google.com",
    media: { type: 0, count: 0, mediaTitle: "", artist: "", streamUrl: "", stream_icon: "" },
  }, error_maps: {} }) } as unknown as API;
  const enriched = await enrichParsedLink(previewApi, { body: link, mediaType: "link", mediaUrl: link });
  assert.equal(enriched.thumbUrl, thumb);
  assert.equal(enriched.body, link + "\nWEWIN MANAGEMENT");
  console.log("Desk media tests passed");
});
