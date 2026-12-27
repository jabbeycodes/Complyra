import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { openPrintable } from "./openFile";
import { appToaster } from "../components/AppToast";

/**
 * T546 (iOS audit 2026-12-19: "Print profile tapped twice … no share sheet
 * or print UI"): in the phone app a Print that cannot open must never look
 * dead. Here the native file bridge is unavailable (no device plugins in
 * Node), so the attempt fails — and openPrintable both rejects with the
 * reason (the chart shows it) and raises an error toast (visible even when
 * the chart's error line is scrolled away).
 */

const g = globalThis as { Capacitor?: unknown };
afterEach(() => {
  delete g.Capacitor;
});

test("a phone Print that cannot open is reported, not silent", async () => {
  g.Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  const seen: string[] = [];
  const original = appToaster.error;
  appToaster.error = ((message: string) => {
    seen.push(message);
    return "t";
  }) as typeof appToaster.error;
  try {
    await assert.rejects(
      openPrintable("profile.pdf", new Blob(["%PDF-1.4"]), "print", undefined),
      /^Error: Could not open printing: /,
    );
  } finally {
    appToaster.error = original;
  }
  assert.equal(seen.length, 1, "one error toast");
  assert.match(seen[0], /^Could not open printing: /);
});
