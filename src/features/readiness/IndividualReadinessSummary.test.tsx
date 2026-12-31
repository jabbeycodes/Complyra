/**
 * D63 display contract: wherever the Individual readiness percentage
 * appears it reads "x of y" with the missing items named beside it, N/A
 * items are listed with their reasons, and status is icon + text. An
 * unknown result shows no figure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { computeIndividualReadiness, healthItemKey, readinessTone, withReadinessExclusion } from "../../data/individualReadiness";
import {
  IndividualReadinessCompact,
  IndividualReadinessPanel,
  individualReadinessLine,
} from "./IndividualReadinessSummary";

const types = [
  { id: "service", label: "Service consent", required: true },
  { id: "media", label: "Photo/media release", required: true },
];

function result(exclusions = [] as ReturnType<typeof withReadinessExclusion>) {
  return computeIndividualReadiness({
    consents: { types, statusOf: (id) => (id === "service" ? "Active" : "Missing") },
    rights: { kind: "never_signed", text: "Not yet signed", packet: null, renewal: null },
    carePlan: false,
    renewals: [{ kind: "physician_orders", status: "overdue", lastUploadedOn: "2025-01-01", nextDueOn: "2026-01-01" }],
    exclusions,
  });
}

test("compact card shows x of y, the percent, and the missing items by name", () => {
  const r = result();
  const html = renderToStaticMarkup(<IndividualReadinessCompact readiness={r} limit={2} />);
  assert.match(html, new RegExp(`${r.completed} of ${r.required} · ${r.percent}%`));
  assert.match(html, /Medication &amp; equipment orders \(annual\) — Overdue: since 2026-01-01/);
  assert.match(html, /\+\d+ more/);
  assert.match(html, /✕<\/span> Items overdue/);
});

test("the dashboard line carries the count and the first missing item", () => {
  const line = individualReadinessLine(result());
  assert.match(line, /^Readiness 1 of \d+ \(\d+%\) · Overdue: Medication & equipment orders \(annual\) \+\d+ more$/);
});

test("the chart panel lists every missing item and every N/A with its reason", () => {
  const exclusions = withReadinessExclusion([], { itemKey: healthItemKey("flu_shot"), reason: "Physician-documented allergy" }, { userId: "u", name: "Test manager" }, "2026-12-17T09:00:00Z");
  const r = result(exclusions);
  const html = renderToStaticMarkup(<IndividualReadinessPanel readiness={r} canExclude onExclude={async () => {}} />);
  for (const item of r.missing) assert.ok(html.includes(`data-item="${item.key}"`), `${item.key} listed`);
  assert.match(html, /Not applicable \(1\) — excluded from the count/);
  assert.match(html, /Flu immunization<\/strong> — Reason: Physician-documented allergy · approved by Test manager on 2026-12-17/);
  assert.match(html, /Mark not applicable/);
});

test("an unknown result shows no figure", () => {
  const r = computeIndividualReadiness({ consents: null, rights: null, carePlan: null, renewals: null, exclusions: [] });
  const html = renderToStaticMarkup(<IndividualReadinessCompact readiness={r} />);
  assert.doesNotMatch(html, /%/);
  assert.match(html, /<strong>—<\/strong>/);
});

test("all items N/A renders 'nothing counted' with every reason — never 100%, never a Complete badge", () => {
  const all = result().items.reduce(
    (list, item) => withReadinessExclusion(list, { itemKey: item.key, reason: `Not served: ${item.key}` }, { userId: "u", name: "Test manager" }),
    [] as ReturnType<typeof withReadinessExclusion>,
  );
  const r = result(all);
  assert.equal(r.required, 0);
  const tone = readinessTone(r);
  assert.equal(tone.tone, "excluded");
  assert.notEqual(tone.label, "Complete");
  assert.match(tone.label, /Nothing counted — all items not applicable/);

  for (const html of [
    renderToStaticMarkup(<IndividualReadinessCompact readiness={r} />),
    renderToStaticMarkup(<IndividualReadinessPanel readiness={r} canExclude onExclude={async () => {}} />),
  ]) {
    assert.match(html, /data-readiness="all-excluded"/);
    assert.match(html, /None counted/);
    assert.doesNotMatch(html, /\d+%/, "no percentage at all");
    assert.doesNotMatch(html, /0 of 0/);
    assert.doesNotMatch(html, /Complete</);
    assert.doesNotMatch(html, /on-track/, "never the green pass badge");
    assert.doesNotMatch(html, /✓/);
    assert.match(html, /data-tone="excluded"/);
    for (const item of r.excluded) assert.ok(html.includes(`Not served: ${item.key}`), `${item.key} reason shown`);
  }
  const line = individualReadinessLine(r);
  assert.equal(line, `Readiness: nothing counted — all ${r.excluded.length} items not applicable`);
  assert.doesNotMatch(line, /%/);
});

/**
 * T526: readers that trim each text node (assistive tech, text extraction,
 * copy tools) ran split JSX pieces together: "approved by <name>on DATE",
 * "Reason:QA…", "exam —Missing:". Each sentence is now one text node, so the
 * hydration markup (renderToString marks every text-node boundary with
 * <!-- -->) has no separator inside these lines.
 */
test("T526: readiness lines are single text nodes with their spaces intact", () => {
  const exclusions = withReadinessExclusion([], { itemKey: healthItemKey("flu_shot"), reason: "QA reason given" }, { userId: "u", name: "Test manager" }, "2026-12-19T09:00:00Z");
  const r = result(exclusions);
  const html = renderToString(<IndividualReadinessPanel readiness={r} canExclude onExclude={async () => {}} />);
  assert.match(html, /Flu immunization<\/strong> — Reason: QA reason given · approved by Test manager on 2026-12-19<\/span>/);
  for (const item of r.missing) {
    const label = item.label.replace(/&/g, "&amp;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(html, new RegExp(`${label}</strong> — (Missing|Overdue): `), `${item.key} keeps the space after the dash`);
  }
  assert.match(html, /<span>Owner: [^<]+<\/span>/);
  // No React text-node separator anywhere inside a readiness list line.
  const lines = html.match(/<li [^>]*data-item=[^>]*>[\s\S]*?<\/li>/g) ?? [];
  assert.ok(lines.length > 0);
  for (const line of lines) assert.doesNotMatch(line, /<!-- -->/, line.slice(0, 120));
  const compact = renderToString(<IndividualReadinessCompact readiness={r} />);
  assert.doesNotMatch(compact, /<!-- -->/);
});

test("T774: the card and the chart say the same words for every open item", () => {
  const r = result();
  const words = (html: string) =>
    new Map([...html.matchAll(/data-item="([^"]+)"[^>]*>(.*?)<\/li>/g)].map(([, key, body]) => [
      key,
      body.replace(/<span class="individual-readiness-meta">.*/, "").replace(/<span aria-hidden="true">.*?<\/span>/, "").replace(/<[^>]+>/g, ""),
    ]));
  const card = words(renderToStaticMarkup(<IndividualReadinessCompact readiness={r} limit={50} />));
  const chart = words(renderToStaticMarkup(<IndividualReadinessPanel readiness={r} canExclude={false} onExclude={async () => {}} />));
  assert.equal(card.size, r.missing.length);
  assert.deepEqual(card, chart);
  for (const [key, text] of card) {
    const state = r.missing.find((item) => item.key === key)!.state;
    assert.match(text, state === "overdue" ? / — Overdue: / : / — Missing: /, key);
    assert.doesNotMatch(text, /Overdue: Overdue/);
  }
});

test("T774: the training-sheet item never says a staffed home has no staff", () => {
  const detail = (staffAtHouse: number | undefined) =>
    computeIndividualReadiness({
      consents: { types, statusOf: () => "Active" },
      rights: { kind: "never_signed", text: "Not yet signed", packet: null, renewal: null },
      carePlan: false,
      renewals: [],
      exclusions: [],
      setup: { diagnosis: true, allergies: "none", contacts: 1, physician: true, staffWithTraining: 0, staffAtHouse },
    }).items.find((item) => item.key === "setup:staff")!.detail;
  assert.equal(detail(0), "No staff assigned to this home yet");
  assert.equal(detail(1), "The 1 staff member at this home has no training sheet for this person yet");
  assert.equal(detail(10), "None of the 10 staff at this home has a training sheet for this person yet");
});

test("items not due yet are listed on their own with a due date, never under missing", () => {
  const r = computeIndividualReadiness({
    consents: { types, statusOf: () => "Active" },
    rights: { kind: "never_signed", text: "Not yet signed", packet: null, renewal: null },
    carePlan: { title: "PCSP" },
    renewals: [{ kind: "annual_physical", status: "current", lastUploadedOn: null, nextDueOn: "2027-01-30" }],
    exclusions: [],
  });
  const chart = renderToStaticMarkup(<IndividualReadinessPanel readiness={r} canExclude onExclude={async () => {}} />);
  assert.match(chart, /Not due yet \(1\)/);
  assert.match(chart, /data-item="health:annual_physical" data-state="not_due"/);
  assert.match(chart, /Due Jan 30, 2027/);
  assert.doesNotMatch(chart, /Annual physical<\/strong> — Missing/);
  const card = renderToStaticMarkup(<IndividualReadinessCompact readiness={r} />);
  assert.match(card, /Not due yet: Annual physical \(due Jan 30, 2027\)/);
});
