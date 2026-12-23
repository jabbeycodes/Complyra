import { test } from "node:test";
import assert from "node:assert/strict";
import type { jsPDF } from "jspdf";
import { drawnText, overlaps } from "../testSupport/pdfInk";
import { startBrandedDoc, stampRecordMark } from "./brandHeader";
import { printedStamp, plainDates } from "./printText";
import { buildSafetyMonthPdf, buildDrillsMonthPdf } from "./monthlyChecksPdf";
import { SAFETY_LINE_DEFS, type EmergencyDrill, type HomeSafetyReport } from "../data/monthlyChecks";
import { evergreenDemoLogoDataUrl } from "../data/branding";

/** T701: what a person sees on the paper, page by page. */
function draw(build: () => jsPDF) {
  const doc = build();
  return { doc, drawn: drawnText(doc) };
}

const brand = { agencyName: "Sample Agency", logoDataUrl: evergreenDemoLogoDataUrl() };
const NOW = "2026-12-22T23:26:58.451Z";

test("T701: the title clears the agency logo instead of touching it", () => {
  const { drawn } = draw(() => startBrandedDoc("Sample Report", brand).doc);
  const title = drawn.find((row) => row.text === "Sample Report")!;
  // The logo ends at y 84; a 16pt title needs about 12pt above its baseline, plus air.
  assert.ok(title.y >= 84 + 12 + 10, `title baseline ${title.y}`);
});

test("T701: every page says its number, and pages after the first say what they belong to", () => {
  const { drawn } = draw(() => {
    const { doc } = startBrandedDoc("Sample Report", brand);
    doc.addPage();
    doc.addPage("letter", "landscape");
    stampRecordMark(doc, { documentId: "sample-1", generatedAt: NOW });
    return doc;
  });
  for (const page of [1, 2, 3]) {
    const label = drawn.find((row) => row.page === page && row.text === `Page ${page} of 3`);
    assert.ok(label, `page ${page} number`);
    const [w, h] = page === 3 ? [792, 612] : [612, 792];
    assert.ok(label!.x + label!.width <= w - 47, "inside the right margin");
    assert.ok(label!.y < h && label!.y > h - 40, "in the footer");
  }
  const running = (page: number) => drawn.some((row) => row.page === page && row.y < 40 && row.text === "Sample Report · Sample Agency");
  assert.deepEqual([running(1), running(2), running(3)], [false, true, true]);
});

test("T701: the footer gives the time in plain Central time, never a raw timestamp", () => {
  const { doc } = startBrandedDoc("Sample Report", brand);
  stampRecordMark(doc, { generatedAt: NOW });
  const out = doc.output();
  assert.ok(out.includes("Printed Dec 22, 2026, 5:26 PM Central"));
  assert.ok(!out.includes("T23:26"));
});

test("T701: a long document id never runs into the page number", () => {
  const { drawn } = draw(() => {
    const { doc } = startBrandedDoc("Sample Report", brand);
    stampRecordMark(doc, { documentId: "x".repeat(140), generatedAt: NOW });
    return doc;
  });
  const mark = drawn.find((row) => row.text.startsWith("Digital record"))!;
  const page = drawn.find((row) => row.text === "Page 1 of 1")!;
  assert.ok(mark.x + mark.width < page.x, `${mark.x + mark.width} vs ${page.x}`);
  assert.ok(mark.text.includes("Printed Dec 22, 2026"), "the time survives; the id is what gets cut");
});

test("T701: a logo that cannot be read still leaves the ComplyRer mark and the agency name", () => {
  const { doc } = startBrandedDoc("Sample Report", { agencyName: "Sample Agency", logoDataUrl: "data:image/png;base64,bad" });
  const out = doc.output();
  assert.ok(out.includes("Sample Agency"));
  assert.ok(!out.includes("COMPLYRER"), "no typed stand-in when the real mark can be drawn");
  assert.match(out, / Do\b/);
});

test("printed dates read as words", () => {
  assert.equal(printedStamp(NOW), "Dec 22, 2026, 5:26 PM Central");
  assert.equal(plainDates("Signed 2026-12-14T20:00:00.000Z"), "Signed Dec 14, 2026, 2:00 PM Central");
  assert.equal(plainDates("1978-01-01"), "Jan 1, 1978");
  assert.equal(plainDates("PCSP 2026 · v2, id 2026-13-99"), "PCSP 2026 · v2, id 2026-13-99");
  assert.equal(plainDates(""), "");
});

const safety = {
  lines: SAFETY_LINE_DEFS.map((def) => ({ key: def.key, dateChecked: "2026-12-04", location: "Hallway", temp: "116 F", extra: "2027-03 / full", checkedBy: "Test Checker" })),
} as unknown as HomeSafetyReport;

test("T701: a long label on the home safety report never prints over its answer", () => {
  const { drawn } = draw(() => buildSafetyMonthPdf({ agencyName: "Sample Agency", siteName: "Sample Home", monthKey: "2026-12", report: safety }));
  assert.ok(drawn.some((row) => row.text.startsWith("Date on extinguisher")));
  assert.deepEqual(overlaps(drawn), []);
});

test("T701: a review heading stays on the same page as its signature line", () => {
  for (let count = 1; count <= 8; count += 1) {
    const drills = Array.from({ length: count }, () => ({
      drillType: "fire", date: "2026-12-20", time: "14:10", evacTime: "2:15", leaderName: "Test Leader", participants: "Everyone", awakeOrSleep: "awake",
    })) as unknown as EmergencyDrill[];
    const { drawn } = draw(() => buildDrillsMonthPdf({ agencyName: "Sample Agency", siteName: "Sample Home", monthKey: "2026-12", drills }));
    const heading = drawn.find((row) => row.text === "Monthly review")!;
    const line = drawn.find((row) => row.text === "Reviewed by (print + sign)")!;
    assert.equal(heading.page, line.page, `${count} drills`);
  }
});
