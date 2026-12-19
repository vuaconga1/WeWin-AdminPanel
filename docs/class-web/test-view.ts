import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  archiveDays,
  dateKey,
  defaultDay,
  liveDays,
  meeting,
  foldText,
} from "../../src/lib/class-sessions";
import type { Board } from "../../src/lib/class-web";

test("Vietnamese schedule, future sessions, bad cells and real zero scores", () => {
  const friday = "2026-12-18";
  const board: Board = {
    members: ["A"],
    excluded: [],
    tests: [],
    attendance: ["Vắng"],
    dailyRequired: false,
    zalo: false,
    cycle: "demo",
    feedback: [],
    values: {
      "D:2026-12-12:daily:A": "0/10",
      "D:2026-12-12:lesson:0": "Unit 1",
      "D:2026-12-13:att:A": "Vắng",
      "D:2026-12-14:att:A": "—",
      "D:2026-12-18:daily:A": "#REF!",
      "D:2026-12-18:lesson:3": " ",
      "D:2026-12-18:daily:B": "4/5",
      "D:2026-12-19:att:A": "Vắng",
    },
  };
  const dates = liveDays(board, [{ code: "A", name: "An" }], friday);
  assert.deepEqual(Object.keys(dates), ["2026-12-12", "2026-12-13"]);
  assert.equal(dates["2026-12-12"].daily.A, "0/10");
  assert.equal(
    defaultDay("T7 08:30 - 10:00; CN 08:30 - 10:00", Object.keys(dates), friday),
    "2026-12-13",
  );
  assert.equal(defaultDay("T6 19:00 - 20:30", Object.keys(dates), friday), friday);
  assert.equal(defaultDay("", [], friday), friday);
  assert.equal(defaultDay("CN 09:00", ["2026-12-18"], friday), friday);
  assert.equal(dateKey("31/02/2026"), "");
  assert.equal(foldText("Đặng Trần"), "dang tran");
  const schedule = "T4 17:00 - 18:30; T6 9:00 - 10:00; T6 17:30 - 19:00";
  assert.deepEqual(meeting(schedule, friday, "18:00"), { rank: 0, start: "17:30", end: "19:00" });
  assert.equal(meeting(schedule, friday, "11:12").rank, 1);
  assert.equal(meeting(schedule, friday, "20:12").rank, 2);
  assert.equal(meeting("Chưa có lịch", friday, "11:12").rank, 3);
});
test("archive uses frozen IDs, not names or row positions", () => {
  const columns = ["Mã", "Tên", "12/12/26", "13/12/26"];
  const days = archiveDays(
    [
      {
        section: "attendance",
        payload: [
          {
            columns,
            rows: [
              ["A", "An", "Đúng giờ", ""],
              ["B", "An", "Vắng", ""],
            ],
          },
        ],
      },
      {
        section: "daily",
        payload: [
          {
            columns,
            rows: [
              ["B", "An", "0/10", ""],
              ["A", "An", "4,5/9", "#N/A"],
            ],
          },
        ],
      },
      {
        section: "lessons",
        payload: [
          {
            rows: [
              ["12/12/2026", "Unit 1"],
              ["13/12/2026", "—"],
            ],
          },
        ],
      },
    ],
    "2026-12-18",
  );
  assert.deepEqual(Object.keys(days), ["2026-12-12"]);
  const day = days["2026-12-12"];
  assert.equal(day.daily.A, "4,5/9");
  assert.equal(day.daily.B, "0/10");
  assert.equal(day.marks.B, "Vắng");
  assert.equal(day.roster.length, 2);
  assert.equal(day.lesson[0], "Unit 1");
});
