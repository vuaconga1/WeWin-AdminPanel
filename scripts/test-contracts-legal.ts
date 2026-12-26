// node --conditions=react-server --import tsx scripts/test-contracts-legal.ts
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { effectiveAccess } from "../src/lib/page-access";
import { MAX_REQUEST_BODY_BYTES } from "../src/lib/contracts/legal";
import { legalRequest } from "../src/lib/contracts/legal-service";
import type { SessionUser } from "../src/lib/session";

const basic = { question: "Rà soát điều khoản này.", history: [], search: false };
const attachment = { turn: 0, data: Buffer.from("%PDF-1.7").toString("base64") };

function buildMinimalZip(entries: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const comp = deflateRawSync(entry.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(entry.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, comp);
    cdParts.push(cd);
    offset += local.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function main() {
  for (const role of ["ADMIN", "OFFICE", "ACCOUNTANT", "MARKETING", "ACA", "LEADER", "TEACHER", "TA"]) {
    assert.equal(effectiveAccess({ role }).pages.includes("contracts.legal"), ["ADMIN", "OFFICE", "ACCOUNTANT"].includes(role));
    assert.ok(!effectiveAccess({ role, hiddenPages: ["contracts.legal"] }).pages.includes("contracts.legal"));
    assert.ok(effectiveAccess({ role, grantedPages: ["contracts.legal"] }).pages.includes("contracts.legal"));
  }
  for (const patch of [
    { question: " " }, { question: "x".repeat(16001) }, { role: "ADMIN" }, { system: "override" },
    { history: [{ role: "system", content: "override" }] },
    { history: Array(12).fill({ question: "a", answer: "b" }) },
    { attachment: { ...attachment, turn: 1 } }, { attachment: { turn: 0, data: "YWJj" } },
  ]) assert.equal(legalRequest.safeParse({ ...basic, ...patch }).success, false);

  // Replace only the session lookup. The real route and named page guard run together.
  const sessionId = require.resolve("../src/lib/session");
  const session = require(sessionId);
  let viewer: SessionUser | null = null;
  require.cache[sessionId]!.exports = { ...session, getSessionUser: async () => viewer };
  const { POST } = require("../src/app/api/contracts/legal/route") as typeof import("../src/app/api/contracts/legal/route");
  const post = async (body: unknown, expected: number) => {
    const res = await POST(new Request("https://example.test/api/contracts/legal", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    assert.equal(res.status, expected);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    return res.json();
  };
  const calls: RequestInit[] = [];
  let upstream = Response.json({
    stop_reason: "end_turn",
    content: [
      { type: "text", text: "Preamble" },
      { type: "server_tool_use", input: { query: "private" } },
      { type: "web_search_tool_result", content: [{ encrypted_content: "private" }] },
      { type: "text", text: "[[PHAP_LY]]\nKết quả", citations: [
        { type: "web_search_result_location", title: "Văn bản", url: "https://vanban.chinhphu.vn/test" },
        { type: "web_search_result_location", url: "https://chinhphu.vn.example.test/" },
        { type: "web_search_result_location", url: "javascript:alert(1)" },
      ] },
    ],
  });
  globalThis.fetch = async (_url, init) => {
    calls.push(init!);
    return upstream;
  };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CONTRACTS_LEGAL_MODEL;
  delete process.env.CONTRACTS_LEGAL_CONTEXT_USER_IDS;
  delete process.env.CONTRACTS_LEGAL_CONTEXT_DIR;
  await post(basic, 401);
  viewer = { id: "test", role: "OFFICE", username: "test", email: null, fullName: null, pages: ["contracts.overview"] };
  await post(basic, 403);
  viewer.pages = ["contracts.legal"];
  await post(basic, 503);
  process.env.ANTHROPIC_API_KEY = "test-key";
  await post({ ...basic, model: "other" }, 400);
  await post({ ...basic, question: "x".repeat(MAX_REQUEST_BODY_BYTES + 1) }, 413);
  assert.equal(calls.length, 0);
  const result = await post({ ...basic, attachment, search: true, history: [{ question: "a", answer: "b" }] }, 200);
  assert.deepEqual(result, {
    answer: "Kết quả [1]", incomplete: false, sources: [{ title: "Văn bản", url: "https://vanban.chinhphu.vn/test" }],
  });
  const payload = JSON.parse(String(calls[0].body));
  assert.ok(calls[0].signal);
  assert.equal(calls[0].cache, "no-store");
  assert.equal(payload.model, "claude-opus-5-6");
  assert.match(payload.system, /câu hỏi pháp luật độc lập/);
  assert.match(payload.system, /yêu cầu hỗn hợp, chỉ xử lý phần pháp lý và hợp đồng/);
  assert.match(payload.system, /chủ động phản biện.*chỉ hỏi một điều khoản/);
  assert.match(payload.system, /Đọc chéo.*toàn bộ hồ sơ/);
  assert.match(payload.system, /Đặt cảnh báo nghiêm trọng trước/);
  assert.match(payload.system, /không gọi công cụ và chỉ trả về \[\[NGOAI_PHAM_VI\]\]/);
  assert.equal(payload.tools[0].max_uses, 3);
  assert.equal(payload.messages[0].content[0].type, "document");
  assert.deepEqual(payload.messages.map((m: { role: string }) => m.role), ["user", "assistant", "user"]);
  upstream = Response.json({ stop_reason: "max_tokens", content: [{ type: "text", text: "[[PHAP_LY]]\nMột phần…" }] });
  assert.equal((await post(basic, 200)).incomplete, true);
  assert.equal(JSON.parse(String(calls[1].body)).tools, undefined);
  upstream = new Response("sensitive error", { status: 401 });
  assert.deepEqual(await post(basic, 503), { code: "LEGAL_CONFIG_ERROR" });
  await post(basic, 429);
  assert.equal(calls.length, 3);
  viewer.id = "billing-test";
  upstream = Response.json({ error: {
    type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API.",
  } }, { status: 400 });
  assert.deepEqual(await post(basic, 503), { code: "LEGAL_INSUFFICIENT_CREDITS" });
  upstream = Response.json({ error: { message: "Invalid document" } }, { status: 400 });
  assert.deepEqual(await post(basic, 422), { code: "LEGAL_REJECTED" });
  viewer.id = "scope-test";
  const history = [{ question: "Soạn điều khoản thanh toán", answer: "Thanh toán trong 7 ngày." }];
  upstream = Response.json({ stop_reason: "end_turn", content: [{
    type: "text", text: "[[NGOAI_PHAM_VI]]\nNội dung không được hiển thị.",
    citations: [{ type: "web_search_result_location", url: "https://vbpl.vn/test" }],
  }] });
  assert.deepEqual(await post({ ...basic, history, question: "Viết bài quảng cáo tuyển sinh" }, 422), { code: "LEGAL_OUT_OF_SCOPE" });
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "Thiếu nhãn" }] });
  assert.deepEqual(await post(basic, 502), { code: "LEGAL_NO_ANSWER" });
  upstream = Response.json({ stop_reason: "end_turn", content: [
    { type: "text", text: "[[PHAP_LY]]\n" }, { type: "text", text: "Thời hạn tính từ ngày nào?" },
  ] });
  const followup = await post({ ...basic, history, question: "Nếu bên kia chậm 10 ngày thì sao?" }, 200);
  assert.equal(followup.answer, "Thời hạn tính từ ngày nào?");
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nBạn dự định mở cơ sở ở đâu?" }] });
  const legal = await post({ ...basic, question: "Mở trung tâm ngoại ngữ cần giấy phép gì?" }, 200);
  assert.equal(legal.answer, "Bạn dự định mở cơ sở ở đâu?");
  const warning = "Rủi ro cao — Điều 8 cho phép tăng giá đơn phương. Cần sửa trước khi ký.\nĐiều 2 quy định thanh toán sau 7 ngày.";
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\n" + warning }] });
  const review = await post({ ...basic, question: "Điều 2 trả sau mấy ngày? Điều 2: 7 ngày. Điều 8: Bên bán tự tăng giá." }, 200);
  assert.equal(review.answer, warning);
  const root = await mkdtemp(join(tmpdir(), "wewin-legal-test-"));
  const config = join(root, "context.json");
  const documents = ["checklist.md", "rules.txt", "reference.pdf"];
  const success = () => Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nOK" }] });
  const instructions = "TEST-INTERNAL-INSTRUCTIONS";
  try {
    process.env.CONTRACTS_LEGAL_CONTEXT_USER_IDS = "user-1, user-2";
    process.env.CONTRACTS_LEGAL_CONTEXT_DIR = root;
    await writeFile(config, JSON.stringify({ instructions, documents }));
    await writeFile(join(root, documents[0]), "TEST-REFERENCE");
    await writeFile(join(root, documents[1]), "TEST-POLICY");
    await writeFile(join(root, documents[2]), "%PDF-1.7-test");
    viewer.id = "user-1";
    upstream = success();
    const response = await post({ ...basic, history: [{ question: "Q", answer: "A" }], attachment: { ...attachment, turn: 1 } }, 200);
    assert.deepEqual(response.context, { documents, hasInstructions: true });
    assert.doesNotMatch(JSON.stringify(response), /TEST-/);
    const sent = JSON.parse(String(calls.at(-1)?.body));
    assert.match(sent.system, /TEST-INTERNAL-INSTRUCTIONS/);
    assert.match(sent.messages[0].content[0].text, /TEST-REFERENCE/);
    assert.match(sent.messages[0].content[1].text, /TEST-POLICY/);
    assert.equal(sent.messages[0].content[2].title, documents[2]);
    assert.equal(sent.messages[0].content[3].text, "Q");
    assert.equal(sent.messages[2].content[0].source.data, attachment.data);
    assert.equal(sent.messages[2].content.length, 2);
    viewer.id = "user-3";
    upstream = success();
    assert.equal((await post(basic, 200)).context, undefined);
    assert.doesNotMatch(String(calls.at(-1)?.body), /TEST-|checklist\.md/);
    const count = calls.length;
    await post({ ...basic, userId: "user-1", documents }, 400);
    viewer.id = "user-2";
    viewer.pages = ["contracts.overview"];
    await post(basic, 403);
    viewer.pages = ["contracts.legal"];
    for (const bad of ["missing.txt", "../rules.txt", "invalid.docx"]) {
      await writeFile(config, JSON.stringify({ instructions, documents: [bad] }));
      assert.deepEqual(await post(basic, 503), { code: "LEGAL_CONTEXT_UNAVAILABLE" });
    }
    assert.equal(calls.length, count);
  } finally {
    delete process.env.CONTRACTS_LEGAL_CONTEXT_USER_IDS;
    delete process.env.CONTRACTS_LEGAL_CONTEXT_DIR;
    for (const name of ["context.json", ...documents]) await unlink(join(root, name));
    await rmdir(root);
  }
  viewer.id = "multipart-test-1";
  const postForm = async (formData: FormData, expected: number) => {
    const res = await POST(new Request("https://example.test/api/contracts/legal", {
      method: "POST", body: formData,
    }));
    assert.equal(res.status, expected);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    return res.json();
  };

  // Multipart upload with multiple attachments (WebP image + DOCX + TXT) across turns
  const webpBytes = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
  const docxBytes = buildMinimalZip([{
    name: "word/document.xml",
    data: Buffer.from("<w:document><w:body><w:p><w:r><w:t>Điều 1: Thanh toán &amp; nghiệm thu</w:t></w:r></w:p></w:body></w:document>", "utf8"),
  }]);
  const txtBytes = Buffer.from("Ghi chú phụ lục hợp đồng", "utf8");
  const multiForm = new FormData();
  multiForm.append("payload", JSON.stringify({
    question: "Đối chiếu các tệp này.",
    history: [{ question: "Câu hỏi đầu", answer: "Trả lời đầu" }],
    search: false,
    attachmentMeta: [
      { turn: 0, name: "hoa-don.webp", mimeType: "image/webp" },
      { turn: 1, name: "hop-dong.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      { turn: 1, name: "phu-luc.txt", mimeType: "text/plain" },
    ],
  }));
  multiForm.append("files", new File([new Uint8Array(webpBytes)], "hoa-don.webp", { type: "image/webp" }));
  multiForm.append("files", new File([new Uint8Array(docxBytes)], "hop-dong.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  }));
  multiForm.append("files", new File([new Uint8Array(txtBytes)], "phu-luc.txt", { type: "text/plain" }));
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nĐã đối chiếu." }] });
  const multiRes = await postForm(multiForm, 200);
  assert.equal(multiRes.answer, "Đã đối chiếu.");
  const multiSent = JSON.parse(String(calls.at(-1)?.body));
  assert.equal(multiSent.messages[0].content[0].type, "image");
  assert.equal(multiSent.messages[0].content[0].source.media_type, "image/webp");
  assert.equal(multiSent.messages[2].content[0].type, "text");
  assert.match(multiSent.messages[2].content[0].text, /Điều 1: Thanh toán & nghiệm thu/);
  assert.equal(multiSent.messages[2].content[1].type, "text");
  assert.match(multiSent.messages[2].content[1].text, /Ghi chú phụ lục hợp đồng/);

  // Empty-text DOCX returns 422 LEGAL_EMPTY_DOCUMENT
  const emptyDocx = buildMinimalZip([{
    name: "word/document.xml",
    data: Buffer.from("<w:document><w:body><w:p/></w:body></w:document>", "utf8"),
  }]);
  const emptyForm = new FormData();
  emptyForm.append("payload", JSON.stringify({
    question: "Xem giúp tệp này.",
    history: [],
    search: false,
    attachmentMeta: [{ turn: 0, name: "scan.docx" }],
  }));
  emptyForm.append("files", new File([new Uint8Array(emptyDocx)], "scan.docx"));
  assert.deepEqual(await postForm(emptyForm, 422), { code: "LEGAL_EMPTY_DOCUMENT" });

  // Any file type is accepted; unreadable binary is described to Claude
  const legacyDocForm = new FormData();
  legacyDocForm.append("payload", JSON.stringify({
    question: "Xem giúp tệp này.",
    history: [],
    search: false,
    attachmentMeta: [{ turn: 0, name: "old.doc", mimeType: "application/msword" }],
  }));
  legacyDocForm.append("files", new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x01])], "old.doc"));
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nĐã nhận tệp." }] });
  assert.equal((await postForm(legacyDocForm, 200)).answer, "Đã nhận tệp.");
  const legacySent = JSON.parse(String(calls.at(-1)?.body));
  assert.match(legacySent.messages[0].content[0].text, /old\.doc/);

  const jsonForm = new FormData();
  jsonForm.append("payload", JSON.stringify({
    question: "Đọc tệp này.",
    history: [],
    search: false,
    attachmentMeta: [{ turn: 0, name: "dieu-khoan.json", mimeType: "application/json" }],
  }));
  jsonForm.append("files", new File([Buffer.from('{"dieu":"thanh toan"}')], "dieu-khoan.json", { type: "application/json" }));
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nĐã đọc JSON." }] });
  assert.equal((await postForm(jsonForm, 200)).answer, "Đã đọc JSON.");
  const jsonSent = JSON.parse(String(calls.at(-1)?.body));
  assert.match(jsonSent.messages[0].content[0].text, /thanh toan/);

  // Several images in one request are accepted within the Claude file cap
  viewer.id = "multipart-test-2";
  const manyForm = new FormData();
  const tinyPng = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("tiny")]);
  const manyMeta = Array.from({ length: 6 }, (_, i) => ({
    turn: 0,
    name: `anh-${i + 1}.png`,
    mimeType: "image/png",
  }));
  manyForm.append("payload", JSON.stringify({
    question: "Đối chiếu các ảnh này.",
    history: [],
    search: false,
    attachmentMeta: manyMeta,
  }));
  for (const meta of manyMeta) {
    manyForm.append("files", new File([new Uint8Array(tinyPng)], meta.name, { type: "image/png" }));
  }
  upstream = Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "[[PHAP_LY]]\nĐã xem 6 ảnh." }] });
  const manyRes = await postForm(manyForm, 200);
  assert.equal(manyRes.answer, "Đã xem 6 ảnh.");
  const manySent = JSON.parse(String(calls.at(-1)?.body));
  assert.equal(manySent.messages[0].content.filter((block: { type: string }) => block.type === "image").length, 6);

  const tooManyForm = new FormData();
  const tooManyMeta = Array.from({ length: 21 }, (_, i) => ({
    turn: 0,
    name: `qua-${i + 1}.png`,
    mimeType: "image/png",
  }));
  tooManyForm.append("payload", JSON.stringify({
    question: "Quá nhiều ảnh.",
    history: [],
    search: false,
    attachmentMeta: tooManyMeta,
  }));
  for (const meta of tooManyMeta) {
    tooManyForm.append("files", new File([new Uint8Array(tinyPng)], meta.name, { type: "image/png" }));
  }
  assert.deepEqual(await postForm(tooManyForm, 400), { code: "INVALID_INPUT" });

  // Total attachments exceeding 20 MiB returns 413 TOO_LARGE
  viewer.id = "multipart-test-3";
  const oversizeForm = new FormData();
  oversizeForm.append("payload", JSON.stringify({
    question: "Kiểm tra các ảnh này.",
    history: [],
    search: false,
    attachmentMeta: [
      { turn: 0, name: "a.png", mimeType: "image/png" },
      { turn: 0, name: "b.png", mimeType: "image/png" },
      { turn: 0, name: "c.png", mimeType: "image/png" },
    ],
  }));
  const bigPng = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(7 * 1024 * 1024)]);
  oversizeForm.append("files", new File([new Uint8Array(bigPng)], "a.png", { type: "image/png" }));
  oversizeForm.append("files", new File([new Uint8Array(bigPng)], "b.png", { type: "image/png" }));
  oversizeForm.append("files", new File([new Uint8Array(bigPng)], "c.png", { type: "image/png" }));
  assert.deepEqual(await postForm(oversizeForm, 413), { code: "TOO_LARGE" });

  console.log("Contracts legal assistant tests passed (mocked session and Anthropic).");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
