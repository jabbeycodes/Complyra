/** T690: the clinician monthly packet as paper. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMonthlyPacket, type MonthlyPacketInput } from "../data/monthlyPacket";
import { buildMarMonth } from "../data/marMonth";
import { emptyProfile } from "../data/planStack";
import type { IndividualRecord, MedInventoryView } from "../data/types";
import type { ShiftNoteView } from "../data/shiftNotes";
import { evergreenDemoLogoDataUrl } from "../data/branding";
import { drawnText, filledBoxes, offThePage, overlaps, pageStreams } from "../testSupport/pdfInk";
import { buildMonthlyPacketPdf, monthlyPacketFileName } from "./monthlyPacketPdf";

function make(meds: number, notes: number, over: Partial<MonthlyPacketInput> = {}) {
  const inventory = Array.from({ length: meds }, (_, i) => ({
    medicationId: `m${i}`, medicationName: `Medicine with a fairly long name number ${i + 1}`, strength: "500 mg delayed release tablet", kind: i % 5 === 4 ? "prn" : "scheduled",
    doseTimes: i % 5 === 4 ? [] : ["08:00", "20:00"], doseExceptions: [], deliveries: [], firstDoseDate: "2026-11-01",
  })) as unknown as MedInventoryView[];
  const packet = buildMonthlyPacket({
    month: "2026-11", today: "2026-12-05", individualId: "i1", name: "Sample Person", dateOfBirth: "1980-02-03", siteName: "Sample Home", agencyName: "Sample Agency", preparedBy: "Test Preparer",
    profile: emptyProfile({ id: "i1", fullName: "Sample Person" } as IndividualRecord),
    mar: buildMarMonth({ month: "2026-11", inventory, marks: [], prnLogs: [], todayIso: "2026-12-05", nowMinutes: 600, windowAfterMinutes: 60 }),
    prnDoses: [], orders: [], health: [], appointments: [], events: [],
    notes: Array.from({ length: notes }, (_, i) => ({ id: `n${i}`, noteDate: `2026-11-${String((i % 30) + 1).padStart(2, "0")}`, shift: "3p–11p", staffName: "Test Staff", summary: "A steady evening with one prompt. ".repeat(6), scores: [] })) as unknown as ShiftNoteView[],
    levelLabels: {}, ...over,
  });
  const doc = buildMonthlyPacketPdf({
    packet, brand: { logoDataUrl: evergreenDemoLogoDataUrl() }, photoDataUrl: evergreenDemoLogoDataUrl(),
    generatedAt: "2026-12-05T19:19:00.000Z",
  });
  return { doc, rows: drawnText(doc), pages: doc.getNumberOfPages() };
}

for (const [label, meds, notes] of [["a small chart", 2, 3], ["a heavy chart", 24, 90], ["an empty chart", 0, 0]] as const) {
  test(`${label} prints on white with nothing cut off, overlapping or unnumbered`, () => {
    const { doc, rows, pages } = make(meds, notes);
    assert.equal(filledBoxes(doc), 0);
    assert.deepEqual(overlaps(rows), []);
    assert.deepEqual(offThePage(doc, rows), []);
    for (let page = 1; page <= pages; page += 1) {
      assert.ok(rows.some((row) => row.page === page && row.text === `Page ${page} of ${pages}`));
      if (page > 1) assert.ok(rows.some((row) => row.page === page && row.y < 40 && row.text.includes("Sample Person")), `page ${page} says whose it is`);
    }
    assert.ok(rows.every((row) => row.size >= 8), "nothing smaller than 8 points");
  });
}

test("the clinician can write, choose and sign, and the block stays on one page", () => {
  const { rows } = make(2, 3);
  const heading = rows.find((row) => row.text === "Clinician review")!;
  for (const wanted of ["Continue medicines as ordered", "Notes and orders", "Clinician name and credentials", "Signature", "Date"]) {
    assert.ok(rows.some((row) => row.text === wanted && row.page === heading.page && row.y > heading.y), wanted);
  }
});

test("the daily MAR grid is on its own landscape page, with its codes explained", () => {
  const { doc, rows } = make(2, 3);
  const grid = rows.find((row) => row.text === "Daily medicine record")!;
  doc.setPage(grid.page);
  assert.equal(doc.internal.pageSize.getWidth(), 792);
  assert.ok(rows.some((row) => row.page === grid.page && row.text.includes("? = No record")));
  assert.ok(rows.some((row) => row.page === grid.page && row.text === "30"), "every day has a column");
});

test("a long medicine name keeps its strength on the MAR grid, and one too long for two lines says it was cut", () => {
  const { doc, rows } = make(24, 0);
  const grid = new Set(rows.filter((row) => row.text === "Daily medicine record").map((row) => row.page));
  for (const page of grid) {
    doc.setPage(page);
    assert.equal(doc.internal.pageSize.getWidth(), 792);
  }
  const words = rows.filter((row) => grid.has(row.page)).map((row) => row.text).join(" ");
  for (let i = 1; i <= 24; i += 1) assert.match(words, new RegExp(`number ${i} 500 mg delayed`), `medicine ${i}`);
  const inventory = [{ medicationId: "m", medicationName: "Extended release combination medicine ".repeat(4), strength: "5 mg", kind: "scheduled", doseTimes: ["08:00"], doseExceptions: [], deliveries: [], firstDoseDate: "2026-11-01" }] as unknown as MedInventoryView[];
  const cut = make(0, 0, { mar: buildMarMonth({ month: "2026-11", inventory, marks: [], prnLogs: [], todayIso: "2026-12-05", nowMinutes: 600, windowAfterMinutes: 60 }) });
  assert.ok(cut.rows.some((row) => row.page === cut.pages && row.text.endsWith("...")));
});

test("an unread part is named on paper", () => {
  const { rows } = make(0, 0, { events: null, mar: null });
  assert.ok(rows.filter((row) => row.text.startsWith("Could not be read")).length >= 3);
});

test("no identity number reaches the paper: not the heading, the running line, or the MAR grid", () => {
  const inventory = [{
    medicationId: "m", medicationName: "Card 123456789", strength: "5 mg", kind: "scheduled", doseTimes: ["08:00"], doseExceptions: [], deliveries: [], firstDoseDate: "2026-11-01",
  }] as unknown as MedInventoryView[];
  const { rows } = make(0, 0, {
    name: "Sample Person 123 45 6789", siteName: "Home 123456789", agencyName: "Agency 123456789", preparedBy: "Preparer 123-45-6789",
    mar: buildMarMonth({ month: "2026-11", inventory, marks: [], prnLogs: [], todayIso: "2026-12-05", nowMinutes: 600, windowAfterMinutes: 60 }),
  });
  assert.deepEqual(rows.filter((row) => /6789/.test(row.text)).map((row) => row.text), []);
  assert.ok(rows.some((row) => row.text.startsWith("Card [number removed]") && rows.some((title) => title.text === "Daily medicine record" && title.page === row.page)));
});

test("the file name says who, what and which month", () => {
  assert.equal(monthlyPacketFileName("Sample Person", "2026-11"), "clinician-packet-sample-person-2026-11.pdf");
});

test("a line under a table clears the table's bottom rule", () => {
  const health = [
    { id: "h1", kind: "skin", occurredOn: "2026-11-04", details: {}, note: "Dry skin", voidedAt: null },
    { id: "h2", kind: "sleep", occurredOn: "2026-11-04", details: {}, note: "", voidedAt: null },
  ] as unknown as MonthlyPacketInput["health"];
  const { doc, rows } = make(0, 0, { health });
  const line = rows.find((row) => row.text.startsWith("Sleep records: 1"))!;
  doc.setPage(line.page);
  const height = doc.internal.pageSize.getHeight();
  const boxes = [...pageStreams(doc)[line.page - 1].matchAll(/([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re/g)]
    .flatMap(([, , y, , h]) => [height - Number(y), height - Number(y) - Number(h)]);
  assert.ok(boxes.length > 0);
  assert.deepEqual(boxes.filter((edge) => edge > line.y - line.size && edge < line.y + 2), [], "a rule runs through the words");
});
