import { test } from "node:test";
import assert from "node:assert/strict";
import { classWebAllowsMode, effectiveClassWebMode } from "../../src/lib/class-web-mode";
import { connector } from "../../src/server/class-web/connector";
import { change } from "../../src/server/class-web/classes";

test("server ceiling fails closed and rejects writes before querying the database", async () => {
  const previous = process.env.CLASS_WEB_MAX_MODE;
  try {
    for (const configured of [undefined, "", "SEND_typo", "READ_ONLY"]) {
      if (configured === undefined) delete process.env.CLASS_WEB_MAX_MODE;
      else process.env.CLASS_WEB_MAX_MODE = configured;
      assert.ok(classWebAllowsMode("READ_ONLY"));
      assert.equal(classWebAllowsMode("WRITE"), false);
      assert.equal(classWebAllowsMode("SEND"), false);
      assert.equal(effectiveClassWebMode("SEND"), "READ_ONLY");
      for (const op of ["sync", "pilot", "claim"]) {
        for (const mode of ["WRITE", "SEND"]) {
          await assert.rejects(connector("NTL", "readonly-test", op, { mode }), { status: 403 });
        }
      }
      for (const action of ["draft", "preview", "publish", "unlock", "discard"]) {
        await assert.rejects(change({ id: "test", role: "ADMIN", fullName: null }, "NTL-WW00001", action, {}), { status: 403 });
      }
    }
    process.env.CLASS_WEB_MAX_MODE = "WRITE";
    assert.ok(classWebAllowsMode("WRITE"));
    assert.equal(classWebAllowsMode("SEND"), false);
    await assert.rejects(connector("XVNT", "readonly-test", "claim", { mode: "SEND" }), { status: 403 });
    process.env.CLASS_WEB_MAX_MODE = "SEND";
    assert.ok(classWebAllowsMode("SEND"));
    assert.equal(effectiveClassWebMode("SEND"), "SEND");
  } finally {
    if (previous === undefined) delete process.env.CLASS_WEB_MAX_MODE;
    else process.env.CLASS_WEB_MAX_MODE = previous;
  }
});
