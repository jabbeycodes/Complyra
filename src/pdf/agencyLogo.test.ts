import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jsPDF } from "jspdf";
import { drawBrandHeader } from "./brandHeader";
import { COMPLYRER_LOCKUP_PNG_DATA_URL } from "../brand/complyrerLockup";
import { evergreenDemoLogoDataUrl } from "../data/branding";

/** The image draws, as [width, height], in page order. */
function images(logoDataUrl: string) {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const y = drawBrandHeader(doc, { agencyName: "Evergreen Care", logoDataUrl }, 48, 52);
  const page = (doc as unknown as { internal: { pages: string[][] } }).internal.pages[1].join("\n");
  const sizes = [...page.matchAll(/([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const nameX = Number(page.match(/([\d.]+) [\d.]+ Td\s*\(Evergreen Care\)/)?.[1]);
  return { sizes, nameX, y };
}

test("a wide agency logo keeps its shape and the name clears it", () => {
  // The lockup is a real wide image (1643 x 512).
  const { sizes, nameX, y } = images(COMPLYRER_LOCKUP_PNG_DATA_URL);
  const [w, h] = sizes[0];
  assert.ok(Math.abs(w / h - 1643 / 512) < 0.02, `${w}x${h}`);
  assert.ok(w <= 120.01 && h <= 40.01);
  assert.ok(nameX >= 48 + w + 8);
  assert.equal(y, 100);
});
test("a square agency logo prints as it did", () => {
  const { sizes, nameX } = images(evergreenDemoLogoDataUrl());
  assert.deepEqual(sizes[0], [40, 40]);
  assert.equal(nameX, 100);
});
test("phone header and phone MAR receive the agency logo", () => {
  const shell = readFileSync("src/features/mobile/MobileShell.tsx", "utf8");
  assert.match(shell.slice(shell.indexOf('className="msh-brand"')), /^[\s\S]{0,300}<AgencyMark/);
  assert.match(shell, /<MobileMar[\s\S]{0,300}logoDataUrl=/);
  assert.match(readFileSync("src/features/mobile/MobileMar.tsx", "utf8"), /<MarMonthGrid[\s\S]{0,300}logoDataUrl=\{logoDataUrl\}/);
});
