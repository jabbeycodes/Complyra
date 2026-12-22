/** T697 / T698: proposals read as words, and nothing says "Added" that is not on the chart. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { distributionStatus } from "../../data/ispConfiguration";
import { normalizeProfile } from "../../data/planStack";
import { TrackableItemCard } from "./ExtractionReviewPage";
import { planChartRows } from "./PlanChartStatus";
import type { PcspExtraction, TrackableItem, TrackableItemKind } from "./documents";

function item(kind: TrackableItemKind, fields: Record<string, unknown>, status: TrackableItem["status"] = "proposed"): TrackableItem {
  return {
    id: `${kind}-1`, uploadId: "u", individualId: "i", kind, title: `The ${kind}`, detail: "", dueDate: null, confidence: 0.9, status, fields,
    distribution: distributionStatus({ itemType: kind, status, detail: fields } as never),
  };
}
const card = (row: TrackableItem) => renderToStaticMarkup(
  <DataContext.Provider value={{ api: {} } as unknown as DataContextValue}>
    <TrackableItemCard item={row} canReview onChanged={() => {}} />
  </DataContext.Provider>,
);

test("T698: diagnosis, allergy and training proposals show labelled rows, never JSON", () => {
  for (const [row, words] of [
    [item("diagnosis", { diagnosis: "Autism", icd_code: "F84.0" }), ["Diagnosis", "Autism", "ICD code", "F84.0"]],
    [item("allergy", { allergen: "Penicillin", allergy_type: "medication", reaction: "Rash", severity: "Severe" }), ["Allergic to", "Penicillin", "Medication", "Rash", "Severe"]],
    [item("training_requirement", { topic: "Seizure response" }), ["Training topic", "Seizure response"]],
  ] as const) {
    const html = card(row);
    for (const word of words) assert.ok(html.includes(word), `${row.kind}: ${word}`);
    assert.doesNotMatch(html, /[{}]|&quot;|icd_code|allergy_type/);
  }
});

test("T697: an item that never reached the chart says so and offers the way to put it there", () => {
  const html = card(item("diagnosis", { diagnosis: "Asthma" }, "activated"));
  assert.match(html, /Not on the chart yet/);
  assert.match(html, /Put on the chart/);
  assert.doesNotMatch(html, />Added</);
  const placed = card(item("diagnosis", { diagnosis: "Asthma", chart_entry: "Asthma" }, "activated"));
  assert.match(placed, /Added to the chart&#x27;s diagnoses/);
  assert.doesNotMatch(placed, /Put on the chart/);
});

test("T697: the summary separates what is on the chart from what still needs a person", () => {
  const profile = normalizeProfile({ fullName: "Person A", dateOfBirth: "1980-01-01" } as never, {} as never);
  const extraction = {
    status: "approved",
    items: [item("diagnosis", { diagnosis: "Asthma" }, "activated"), item("allergy", { allergen: "Latex", chart_entry: "Latex" }, "activated")],
    structured: { planStartDate: { value: "2026-12-01" }, planEndDate: { value: null } },
  } as unknown as PcspExtraction;
  const rows = Object.fromEntries(planChartRows({
    extraction, profile, config: { isDraft: true, published: null, program: { tasks: [{}, {}] } } as never,
  }).map((row) => [row.key, row]));
  assert.equal(rows.diagnosis.state, "needs");
  assert.equal(rows.diagnosis.action, "place");
  assert.equal(rows.allergy.state, "done");
  assert.match(rows.dates.detail, /does not state the plan’s end date.*2026/);
  assert.equal(rows.dates.action, "dates");
  assert.match(rows.isp.detail, /2 tasks in a draft/);
  assert.match(rows.cover.detail, /DMH ID/);
});
