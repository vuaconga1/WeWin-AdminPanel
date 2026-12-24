import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  createLeaveScheduleHandler,
  isSensitiveLeaveHeader,
  receiveLeaveSchedule,
  stripSensitiveLeaveColumns,
} from "../../src/server/leave-schedule-server.mjs";

const TEST_SECRET = "a".repeat(64);

function signedRequest(bodyObj: unknown, stamp = String(Math.floor(Date.now() / 1000)), secret = TEST_SECRET) {
  const body = typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj);
  const sig = createHmac("sha256", secret)
    .update(stamp + "\n")
    .update(body, "utf8")
    .digest("hex");
  return new Request("https://admin.wewin.edu.vn/api/internal/leave-schedule/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Leave-Time": stamp,
      "X-Leave-Signature": sig,
    },
    body,
  });
}

test("stripSensitiveLeaveColumns removes email columns while preserving multiline leave rows", () => {
  assert.equal(isSensitiveLeaveHeader("Địa chỉ email"), true);
  assert.equal(isSensitiveLeaveHeader("Email address"), true);
  assert.equal(isSensitiveLeaveHeader("Your name - Họ và tên"), false);

  const clean = stripSensitiveLeaveColumns(
    ["Dấu thời gian", "Họ và tên", "Địa chỉ email", "Khoảng thời gian nghỉ phép", "Type", "Số ngày nghỉ"],
    [
      [
        "26/12/2023 8:12:53",
        "Vy Anh Tuấn",
        "tuan@wewin.edu.vn",
        "1. 09/01/2024\n- KET E7: 17:30 - 19:00",
        "Vacation Leave",
        "2",
      ],
    ],
  );
  assert.deepEqual(clean.headers, [
    "Dấu thời gian",
    "Họ và tên",
    "Khoảng thời gian nghỉ phép",
    "Type",
    "Số ngày nghỉ",
  ]);
  assert.deepEqual(clean.rows, [
    [
      "26/12/2023 8:12:53",
      "Vy Anh Tuấn",
      "1. 09/01/2024\n- KET E7: 17:30 - 19:00",
      "Vacation Leave",
      "2",
    ],
  ]);
});

test("receiveLeaveSchedule enforces HMAC, replay window, strips email, and createLeaveScheduleHandler gates access", async () => {
  const prevSecret = process.env.LEAVE_SYNC_SECRET;
  process.env.LEAVE_SYNC_SECRET = TEST_SECRET;

  let stored: { synced_at: string; sheet_name: string; headers: string[]; rows: string[][] } | null = null;
  const fakeDb = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes("INSERT INTO wewin_leave_schedule")) {
        const [syncedAt, sheetName, headersJson, rowsJson] = params as [string, string, string, string];
        if (!stored || stored.synced_at < syncedAt) {
          stored = {
            synced_at: syncedAt,
            sheet_name: sheetName,
            headers: JSON.parse(headersJson),
            rows: JSON.parse(rowsJson),
          };
        }
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("SELECT synced_at")) {
        return stored ? { rowCount: 1, rows: [stored] } : { rowCount: 0, rows: [] };
      }
      throw new Error("Unexpected SQL: " + sql);
    },
  };

  try {
    // Reject bad signature
    const badSig = await receiveLeaveSchedule(
      signedRequest({ asOf: new Date().toISOString(), sheetName: "Test", headers: ["A"], rows: [] }, undefined, "b".repeat(64)),
      fakeDb,
    );
    assert.equal(badSig.status, 403);

    // Reject expired timestamp (> 5 min old)
    const oldStamp = String(Math.floor(Date.now() / 1000) - 600);
    const expired = await receiveLeaveSchedule(
      signedRequest({ asOf: new Date(Number(oldStamp) * 1000).toISOString(), sheetName: "Test", headers: ["A"], rows: [] }, oldStamp),
      fakeDb,
    );
    assert.equal(expired.status, 403);

    // Valid signed payload with email column -> email stripped before persistence
    const okRes = await receiveLeaveSchedule(
      signedRequest({
        asOf: new Date().toISOString(),
        sheetName: "Biểu mẫu nghỉ phép",
        headers: ["Dấu thời gian", "Họ và tên", "Địa chỉ email", "Type", "Số ngày nghỉ"],
        rows: [["22/02/2024 11:54:57", "Hoàng Sách Lâm", "backoffice@wewin.edu.vn", "nghỉ phép năm 2024", "1"]],
      }),
      fakeDb,
    );
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { ok: boolean; rows: number; columns: number };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.rows, 1);
    assert.equal(okBody.columns, 4);
    assert.ok(!stored!.headers.some((h) => /email/i.test(h)));

    // Unauthorized reader -> 403
    const deniedHandler = createLeaveScheduleHandler(async () => false, fakeDb);
    const denied = await deniedHandler(new Request("https://admin.wewin.edu.vn/api/admin/leave-schedule"));
    assert.equal(denied.status, 403);

    // Authorized reader -> 200 with private, no-store and no email column
    const allowedHandler = createLeaveScheduleHandler(async () => true, fakeDb);
    const readRes = await allowedHandler(new Request("https://admin.wewin.edu.vn/api/admin/leave-schedule"));
    assert.equal(readRes.status, 200);
    assert.equal(readRes.headers.get("cache-control"), "private, no-store");
    const readBody = (await readRes.json()) as { headers: string[]; rows: string[][] };
    assert.deepEqual(readBody.headers, ["Dấu thời gian", "Họ và tên", "Type", "Số ngày nghỉ"]);
    assert.equal(readBody.rows[0][1], "Hoàng Sách Lâm");
  } finally {
    if (prevSecret === undefined) delete process.env.LEAVE_SYNC_SECRET;
    else process.env.LEAVE_SYNC_SECRET = prevSecret;
  }
});
