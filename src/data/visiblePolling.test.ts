import { afterEach, test, mock } from "node:test";
import assert from "node:assert/strict";
import { pollWhileVisible } from "./visiblePolling";

const real = Object.getOwnPropertyDescriptor(globalThis, "document");
afterEach(() => {
  mock.timers.reset();
  if (real) Object.defineProperty(globalThis, "document", real);
  else delete (globalThis as { document?: unknown }).document;
});

function page(visibilityState: "visible" | "hidden") {
  const target = Object.assign(new EventTarget(), { visibilityState });
  Object.defineProperty(globalThis, "document", { value: target, configurable: true, writable: true });
  return (next: "visible" | "hidden") => {
    target.visibilityState = next;
    target.dispatchEvent(new Event("visibilitychange"));
  };
}

function polling() {
  mock.timers.enable({ apis: ["setInterval"] });
  let reads = 0;
  const stop = pollWhileVisible(() => { reads++; }, 1_000);
  return { stop, reads: () => reads };
}

test("reads on every turn while visible, never while hidden, and at once on return", () => {
  const show = page("visible");
  const poll = polling();
  mock.timers.tick(2_000);
  assert.equal(poll.reads(), 2);
  show("hidden");
  mock.timers.tick(60_000);
  assert.equal(poll.reads(), 2);
  show("visible");
  assert.equal(poll.reads(), 3);
  mock.timers.tick(1_000);
  assert.equal(poll.reads(), 4, "one timer, not two");
});

test("a tab opened in the background waits until it is looked at", () => {
  const show = page("hidden");
  const poll = polling();
  mock.timers.tick(5_000);
  assert.equal(poll.reads(), 0);
  show("visible");
  assert.equal(poll.reads(), 1);
});

test("stopping ends the turns and the return read", () => {
  const show = page("visible");
  const poll = polling();
  poll.stop();
  show("hidden");
  show("visible");
  mock.timers.tick(5_000);
  assert.equal(poll.reads(), 0);
});

test("with no page it simply repeats", () => {
  delete (globalThis as { document?: unknown }).document;
  const poll = polling();
  mock.timers.tick(3_000);
  assert.equal(poll.reads(), 3);
  poll.stop();
});
