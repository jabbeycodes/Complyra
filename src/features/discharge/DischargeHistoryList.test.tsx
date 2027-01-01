/**
 * T536 / T538 — the discharge history list (archived chart + active chart
 * after a re-admission) and the phone's discharged-people toggle.
 * Test people are generic.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DischargeHistoryList, dischargeHistoryLine } from "./DischargeHistoryList";
import MobileDischargedList from "../mobile/MobileDischargedList";
import type { DischargeHistoryRow } from "../../data/individualDischarge";
import type { DischargedIndividualView } from "../../data/localApi";

const ROWS: DischargeHistoryRow[] = [
  {
    id: "r2", kind: "readmitted", reasonLabel: "", note: "Returned after a short stay",
    siteName: "Sample House", actedByName: "Sample Admin", createdAt: "2026-12-19T19:41:26Z",
  },
  {
    id: "r1", kind: "discharged", reasonLabel: "Moved to another provider", note: "Moved near family",
    siteName: "Sample Annex", actedByName: "Sample Manager", createdAt: "2026-12-19T19:33:28Z",
  },
];

test("T536: each history line says what, the house, the reason, who and the note — no dates (D68)", () => {
  assert.equal(dischargeHistoryLine(ROWS[1]), "Discharged from Sample Annex — Moved to another provider (by Sample Manager)");
  assert.equal(dischargeHistoryLine(ROWS[0]), "Re-admitted to Sample House (by Sample Admin)");
  assert.equal(dischargeHistoryLine({ ...ROWS[1], siteName: "", actedByName: "" }), "Discharged from a house — Moved to another provider");

  const html = renderToStaticMarkup(<DischargeHistoryList rows={ROWS} />);
  assert.match(html, /Note: Moved near family/);
  assert.match(html, /Note: Returned after a short stay/);
  assert.doesNotMatch(html, /2026|Dec(ember)?\b|19:/, "no date or time on screen");
});

function discharged(id: string, name: string): DischargedIndividualView {
  return {
    id, name, site: "Sample House", siteId: "h1", dateOfBirth: "1980-01-15", manager: "",
    initials: name.slice(0, 2), color: "#3f5c3b", profile: null,
    status: "discharged", reasonLabel: "Chose to leave services", note: "", dischargedByName: "Sample Admin",
  } as DischargedIndividualView;
}

test("T538: the phone shows a collapsed discharged-people toggle with the count, and nothing when there are none", () => {
  const html = renderToStaticMarkup(
    <MobileDischargedList people={[discharged("a", "Sample Person"), discharged("b", "Test Resident")]} onPick={() => {}} />,
  );
  assert.match(html, /Show discharged people \(2\)/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /Sample Person/, "collapsed by default");
  assert.equal(renderToStaticMarkup(<MobileDischargedList people={[]} onPick={() => {}} />), "");
});
