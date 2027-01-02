/** Issue #96 — the printed monthly shift notes report. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildShiftNoteMonthlyReportPdf, shiftNoteMonthlyReportFileName } from "./shiftNoteMonthlyReportPdf";

type Input = Parameters<typeof buildShiftNoteMonthlyReportPdf>[0];

function report(over: Partial<Input> = {}) {
  const objectives = over.objectives ?? [
    { title: "Community", instructions: "Offer choices of favorite activities." },
    { title: "Housework", instructions: "" },
  ];
  const doc = buildShiftNoteMonthlyReportPdf({
    brand: { agencyName: "Evergreen Care", agencyIdentity: { address: "12 Main St" } },
    individualName: "Individual One",
    individualIdLabel: "ID-1",
    siteName: "Cedar House",
    monthLabel: "October 2026",
    monthKey: "2026-10",
    generatedBy: "Pat Manager",
    generatedAt: "2026-11-01T03:30:00Z",
    plans: [{ name: "2026 ISP", schedule: "Per shift", scales: "Yes/No" }],
    objectives,
    scoreSummary: objectives.map((objective, index) => ({
      taskId: `t${index}`, taskNumber: index + 1, taskTitle: objective.title,
      yes: 8, no: 2, refused: 1, other: 0, daysScored: 10, daysUnscored: 21, yesPercent: 73,
      weeks: [1, 2, 3, 4, 5].map((week) => ({ week, dayRange: `${week}`, yes: 1, no: 0, refused: 0, other: 0 })),
    })),
    grid: objectives.map(() => Array.from({ length: 31 }, (_, day) => (day % 5 === 0 ? ["Y · JM"] : []))),
    signatures: [{ name: "Staff One", initials: "JM", title: "Direct Support Professional" }],
    summary: null,
    ...over,
  });
  return { doc, text: Buffer.from(doc.output("arraybuffer")).toString("latin1") };
}

test("the file is named for the person and month", () => {
  assert.equal(
    shiftNoteMonthlyReportFileName("Individual One", "2026-02"),
    "complyrer-shift-notes-monthly-report-individual-one-2026-02.pdf",
  );
});

test("it carries the agency's details, the scores and the staff behind the initials", () => {
  const { text } = report();
  for (const words of ["Evergreen Care", "12 Main St", "Monthly score summary", "Yes %", "73%", "Week 2", "Staff One"]) {
    assert.ok(text.includes(words), words);
  }
  assert.ok(text.includes("No summary written yet."));
});

test("times are Central, so an evening on the last day stays in the month", () => {
  assert.ok(report().text.includes("Oct 31, 2026, 10:30 PM Central"));
});

test("a summary says whether it is signed", () => {
  const summary = { narrative: "A calm month.", signedByName: "", signedByTitle: "", signedAt: "" };
  assert.ok(report({ summary }).text.includes("Draft. Not signed."));
  const signed = report({
    summary: { ...summary, signedByName: "Pat Manager", signedByTitle: "Program Manager", signedAt: "2026-11-01T14:00:00Z" },
  }).text;
  assert.ok(signed.includes("Pat Manager"));
  assert.ok(!signed.includes("Not signed"));
});

test("every page after the first says whose report it is, and no score is left off", () => {
  const objectives = Array.from({ length: 8 }, (_, index) => ({ title: `Objective ${index} ${"long title ".repeat(12)}`, instructions: "" }));
  const grid = objectives.map(() => Array.from({ length: 31 }, () => ["Y · A1", "N · B2", "Y · C3", "N · D4", "R · E5", "Y · F6"]));
  const { doc, text } = report({ objectives, grid });
  const pages = doc.getNumberOfPages();
  assert.ok(pages > 2);
  assert.equal(text.split("Shift Notes Monthly Report \\267 Individual One").length - 1 || text.split("Shift Notes Monthly Report · Individual One").length - 1, pages - 1);
  assert.equal((text.match(/F6\) Tj|F6\) '|\(F6\)/g) ?? []).length, 8 * 31);
  assert.ok(!text.includes("more"));
});
