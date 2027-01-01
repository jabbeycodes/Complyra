import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

/**
 * macOS and Windows disks ignore letter case, so two tracked files whose
 * paths differ only by case resolve to the same file there. That broke the
 * Mac build once (SettingsDiscovery.ts vs settingsDiscovery.ts). Linux CI
 * cannot see the problem by building, so check the tracked paths directly.
 */
test("no two tracked files differ only by letter case", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const file of files) {
    const key = file.toLowerCase();
    const earlier = seen.get(key);
    if (earlier !== undefined && earlier !== file) clashes.push(`${earlier} <-> ${file}`);
    else seen.set(key, file);
  }
  assert.deepEqual(clashes, [], `Paths that collide on case-insensitive disks:\n${clashes.join("\n")}`);
});
