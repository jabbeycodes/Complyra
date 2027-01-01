/** T697 / T698: proposals read as words, and nothing says "Added" that is not on the chart. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { distributionStatus } from "../../data/ispConfiguration";
import { normalizeProfile } from "../../data/planStack";
import { TrackableItemCard } from "./ExtractionReviewPage";
import { bulkResultText, planChartRows } from "./PlanChartStatus";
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

test("a bulk Add never counts an item that did not reach the chart as added", () => {
  const added = [
    item("diagnosis", { diagnosis: "Gout" }, "activated"),
    item("diagnosis", { diagnosis: "Asthma", chart_entry: "Asthma" }, "activated"),
    item("diagnosis", { diagnosis: "Epilepsy", already_on_chart: true }, "activated"),
    item("training_requirement", { topic: "Seizures" }, "activated"),
  ];
  assert.equal(bulkResultText("add", added, 1),
    "1 added. 1 already on the chart. 1 kept with this review. 1 not on the chart yet. 1 not saved.");
  assert.equal(bulkResultText("add", [added[0]], 0), "1 not on the chart yet.");
  assert.equal(bulkResultText("place", [added[0]], 0), "1 not on the chart yet.");
  assert.equal(bulkResultText("decline", [item("diagnosis", {}, "dismissed")], 0), "1 declined.");
});

test("plan dates that cannot be right ask for a check, never read as done, and offer no fill button", () => {
  const row = (plan: [string | null, string | null], cover: [string, string]) => planChartRows({
    extraction: { status: "approved", items: [], structured: { planStartDate: { value: plan[0] }, planEndDate: { value: plan[1] } } } as unknown as PcspExtraction,
    profile: { ...normalizeProfile({ fullName: "Person A", dateOfBirth: "1980-01-01" } as never, {} as never), implementationStart: cover[0], implementationEnd: cover[1] },
    config: null,
  }).find((entry) => entry.key === "dates")!;
  for (const [plan, cover, why] of [
    [["2027-12-01", "2026-11-30"], ["", ""], /ends before it starts/],
    [["2027-12-01", "2026-11-30"], ["2027-12-01", "2026-11-30"], /ends before it starts/],
    [["2026-12-01", "2027-11-30"], ["2028-01-01", ""], /does not fit the date already/],
    [["2026-12-01", null], ["", "2026-01-01"], /does not fit the date already/],
    [["2026-12-01", "2027-11-30"], ["2027-12-01", "2026-11-30"], /do not fit together/],
  ] as [[string | null, string | null], [string, string], RegExp][]) {
    const got = row(plan, cover);
    assert.equal(got.state, "needs");
    assert.equal(got.action, "chart");
    assert.match(got.detail, /^Check these dates\. /);
    assert.match(got.detail, why);
  }
  const rolled = row(["2026-02-31", "2027-02-28"], ["", "2027-02-28"]);
  assert.equal(rolled.state, "needs");
  assert.match(rolled.detail, /start date “2026-02-31” cannot be read as a date/);
  assert.doesNotMatch(rolled.detail, /Mar/);
  assert.equal(row(["2026-12-01", "2027-11-30"], ["", ""]).action, "dates");
  assert.equal(row(["2026-12-01", "2027-11-30"], ["2026-12-01", "2027-11-30"]).state, "done");
});
