import { strict as assert } from "node:assert";
import { test } from "node:test";
import { failedRead, pickRead } from "../../src/server/class-web/reads";

const now = new Date("2025-04-03T10:00:00Z"); // Thursday, 17:00 in Vietnam
const ago = (ms: number) => new Date(now.getTime() - ms);
const blank = { openedAt: null, dataAt: null, retryReadAt: null, readFailures: 0 };

test("backoff grows to one hour; opening a class cannot bypass it", () => {
  for (const [count, minutes] of [5, 15, 60, 60].entries()) {
    const failure = failedRead(count, now.getTime());
    assert.equal(failure.readFailures, count + 1);
    assert.equal(failure.retryReadAt.getTime(), now.getTime() + minutes * 60000);
    const row = { ...failure, id: "A", openedAt: now };
    assert.equal(
      pickRead([row], () => "", now, true),
      undefined,
    );
    assert.equal(pickRead([row], () => "", failure.retryReadAt, true)?.id, "A");
    assert.equal(pickRead([row], () => "", failure.retryReadAt, false)?.background, false);
    assert.equal(
      pickRead([{ ...row, openedAt: null }], () => "", failure.retryReadAt, false),
      undefined,
    );
  }
});

test("a fresh open outranks a due demand retry even when its id sorts last", () => {
  const retry = { ...failedRead(0, ago(300000).getTime()), id: "A", openedAt: ago(300000) };
  const open = { ...blank, id: "Z", openedAt: now };
  for (const preload of [false, true]) {
    assert.equal(pickRead([retry, open], () => "", now, preload)?.id, open.id);
    assert.equal(pickRead([retry], () => "", now, preload)?.id, retry.id);
  }
});

test("foreground outranks imminent classes, then cold and day-old classes", () => {
  const schedules = new Map([
    ["soon", "T5 17:30"],
    ["later", "T5 19:00"],
  ]);
  const rows = [
    { ...blank, id: "young", dataAt: ago(86400000 - 1) },
    { ...blank, id: "old", dataAt: ago(86400000) },
    { ...blank, id: "cold" },
    { ...blank, id: "later" },
    { ...blank, id: "soon", dataAt: ago(1800000) },
    { ...blank, id: "open", openedAt: now, dataAt: ago(55000) },
    { ...blank, id: "fresh", openedAt: now, dataAt: ago(54999) },
  ];
  const next = () => pickRead(rows, (id) => schedules.get(id) ?? "", now, true)?.id;
  for (const id of ["open", "soon", "later", "cold", "old"]) {
    assert.equal(next(), id);
    rows.splice(
      rows.findIndex((row) => row.id === id),
      1,
    );
  }
  assert.equal(next(), undefined);
});
