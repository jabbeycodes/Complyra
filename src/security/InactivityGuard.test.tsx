import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import InactivityGuard from "./InactivityGuard";
import { INACTIVITY_TIMEOUT_MS } from "./inactivity";

test("a restored session evaluates its old activity before rendering records", async () => {
  const dom = new JSDOM("<div id=root></div>");
  const originals = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById("root")!);
  let signOuts = 0;
  try {
    for (const [index, minutes, idleTime, visible] of [
      ["expired", 30, INACTIVITY_TIMEOUT_MS + 5_000, false],
      ["active", 30, 60_000, true],
      ["disabled", null, INACTIVITY_TIMEOUT_MS * 2, true],
      ["missing", 30, Date.now(), false],
    ] as const) {
      await act(async () => root.render(
        <InactivityGuard
          key={index}
          minutes={minutes}
          initialActivity={Date.now() - idleTime}
          onActivity={() => {}}
          onSignOut={() => { signOuts += 1; }}
        >
          <div>Agency record</div>
        </InactivityGuard>,
      ));
      assert.equal(document.body.textContent?.includes("Agency record"), visible, index);
    }
    assert.equal(signOuts, 2);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, originals);
  }
});
