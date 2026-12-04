import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { INACTIVITY_TIMEOUT_MS } from "./inactivity";

async function touchAfterSleep(native: boolean): Promise<number> {
  const dom = new JSDOM("<div id=root></div>", { url: "https://localhost/" });
  const saved = new Map<string, unknown>();
  for (const k of ["window", "document", "HTMLElement", "Element", "Node"]) {
    saved.set(k, (globalThis as any)[k]);
    (globalThis as any)[k] = k === "window" ? dom.window : (dom.window as any)[k];
  }
  if (native) (globalThis as any).Capacitor = { isNativePlatform: () => true };
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const realNow = Date.now;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: Guard } = await import("./InactivityGuard");
  let outs = 0;
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await React.act(async () => root.render(<Guard onSignOut={() => { outs += 1; }}>x</Guard>));
    const t = realNow();
    Date.now = () => t + INACTIVITY_TIMEOUT_MS + 5_000;
    await React.act(async () => {
      dom.window.dispatchEvent(new dom.window.Event("touchstart"));
      dom.window.dispatchEvent(new dom.window.Event("touchstart"));
    });
    return outs;
  } finally {
    Date.now = realNow;
    await React.act(async () => root.unmount());
    for (const [k, v] of saved) (globalThis as any)[k] = v;
    delete (globalThis as any).Capacitor;
  }
}

test("in the phone app, the first touch after a long sleep signs out instead of restarting the clock", async () => {
  assert.equal(await touchAfterSleep(true), 1);
});

test("on the website a touch keeps the existing behaviour (the timer signs out)", async () => {
  assert.equal(await touchAfterSleep(false), 0);
});
