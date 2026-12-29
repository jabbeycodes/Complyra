import { test } from "node:test";
import assert from "node:assert/strict";
import { onHardwareBack } from "./nativeShell";

test("Back closes an open dialog, then goes back, then leaves the app", () => {
  const run = (dialogOpen: boolean, canGoBack: boolean) => {
    const did: string[] = [];
    onHardwareBack({ dialogOpen, canGoBack }, {
      closeDialog: () => did.push("close"), back: () => did.push("back"), leave: () => did.push("leave"),
    });
    return did.join();
  };
  assert.equal(run(true, true), "close");
  assert.equal(run(false, true), "back");
  assert.equal(run(false, false), "leave");
});
