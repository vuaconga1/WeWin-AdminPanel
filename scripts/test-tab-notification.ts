// node --import tsx scripts/test-tab-notification.ts
import assert from "node:assert/strict";
import { installTabNotification } from "../src/lib/tab-notification";

const normal = "WeWIN Admin Panel";
const alert = "🔴 Bạn có thông báo mới";
const page = Object.assign(new EventTarget(), {
  title: normal,
  hidden: true,
  hasFocus: () => !page.hidden,
});
let timeout: (() => void) | undefined;
function runTimeout() {
  assert.ok(timeout);
  timeout();
}
const browser = Object.assign(new EventTarget(), {
  setTimeout(fn: () => void, ms: number) {
    assert.equal(ms, 8000);
    timeout = fn;
    return 1;
  },
  clearTimeout() { timeout = undefined; },
});
Object.assign(globalThis, { document: page, window: browser });

// No AudioContext in this test. A blocked chime must not break the title.
const tab = installTabNotification("test");
assert.equal(page.title, normal);
tab.show();
assert.equal(page.title, alert);
assert.equal(timeout, undefined);
page.hidden = false;
page.dispatchEvent(new Event("visibilitychange"));
assert.equal(page.title, normal);

tab.show();
assert.equal(page.title, alert);
runTimeout();
assert.equal(page.title, normal);
tab.show();
browser.dispatchEvent(new Event("pointerdown"));
assert.equal(page.title, normal);
tab.show();
page.hidden = true;
browser.dispatchEvent(new Event("blur"));
assert.equal(timeout, undefined);
assert.equal(page.title, alert);
browser.dispatchEvent(new Event("focus"));
assert.equal(page.title, alert);
page.hidden = false;
browser.dispatchEvent(new Event("focus"));
assert.equal(page.title, normal);

tab.show();
page.title = "IT Ticket";
tab.dispose();
assert.equal(page.title, "IT Ticket");
assert.equal(timeout, undefined);
console.log("Tab notification title, focus, timeout and cleanup passed");
