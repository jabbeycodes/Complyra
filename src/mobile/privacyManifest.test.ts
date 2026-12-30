import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
 * Apple compares the app's privacy manifest, its App Store privacy answers and
 * the privacy policy. When the app starts or stops collecting something, all
 * three change together (docs/app-store.md section 6).
 */
const manifest = readFileSync("ios/App/App/PrivacyInfo.xcprivacy", "utf8");
const policy = readFileSync("marketing/privacy/index.html", "utf8");

test("the privacy manifest declares exactly what the app collects", () => {
  const types = [...manifest.matchAll(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>NSPrivacyCollectedDataType(\w+)<\/string>/g)]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(types, [
    "DeviceID",
    "EmailAddress",
    "Health",
    "Name",
    "OtherUserContent",
    "PhoneNumber",
    "PhotosorVideos",
    "PreciseLocation",
    "UserID",
  ]);
});

test("the privacy policy covers location, the device identifier, dictation and AI", () => {
  for (const heading of ["Location.", "Device identifier.", "Dictation.", "Google Cloud (Vertex AI)"]) {
    assert.ok(policy.includes(`<strong>${heading}</strong>`), heading);
  }
});

test("the page and the script that writes it say the same thing", () => {
  const script = readFileSync("scripts/write-marketing-legal.mjs", "utf8");
  const start = policy.indexOf("<h2>Information we collect</h2>");
  const end = policy.indexOf("<h2>Children</h2>");
  assert.ok(start > 0 && end > start);
  assert.ok(script.includes(policy.slice(start, end)));
});
