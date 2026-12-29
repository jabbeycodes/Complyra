/**
 * #421 follow-up — allergy and medication proposals ALWAYS carry the
 * "Needs human check" flag, whatever the model's confidence.
 *
 * The #421 ship note promised it, but the flag was purely threshold-based,
 * so a high-confidence allergy or medication showed only "High confidence".
 * This pins the kind rule at both render sites — the proposal card (right
 * column) and the extracted-data rows (left column) — and that the
 * threshold rule is unchanged for every other kind.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/documents/humanCheckFlag.test.tsx
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { ConfidenceNote, ItemList, TrackableItemCard } from "./ExtractionReviewPage";
import {
  ALWAYS_HUMAN_CHECK_KINDS,
  extractionListSections,
  needsHumanCheck,
  type TrackableItem,
  type TrackableItemKind,
} from "./documents";

const FLAG = "Needs human check";

function proposal(kind: TrackableItemKind, confidence: number | null): TrackableItem {
  return {
    id: `item-${kind}`,
    uploadId: "upload-1",
    individualId: "individual-1",
    kind,
    title: `Proposed ${kind}`,
    detail: "",
    dueDate: null,
    confidence,
    status: "proposed",
  };
}

function renderCard(item: TrackableItem): string {
  // The card only touches the API on user actions; a stub context renders it.
  const context = { api: {} } as unknown as DataContextValue;
  return renderToStaticMarkup(
    <DataContext.Provider value={context}>
      <TrackableItemCard item={item} canReview={false} onChanged={() => {}} />
    </DataContext.Provider>,
  );
}

describe("needsHumanCheck: kind rule for allergies and medications", () => {
  it("always flags allergy and medication, at any confidence or none", () => {
    for (const kind of ["allergy", "medication"] as const) {
      for (const confidence of [0.99, 0.85, 0.7, 0.3, null, undefined]) {
        assert.equal(needsHumanCheck(confidence, kind), true, `${kind} @ ${confidence}`);
      }
    }
    assert.deepEqual([...ALWAYS_HUMAN_CHECK_KINDS].sort(), ["allergy", "medication"]);
  });

  it("keeps the threshold rule for every other kind", () => {
    assert.equal(needsHumanCheck(0.95, "diagnosis"), false);
    assert.equal(needsHumanCheck(0.7, "diagnosis"), false);
    assert.equal(needsHumanCheck(0.69, "diagnosis"), true);
    assert.equal(needsHumanCheck(null, "diagnosis"), false);
    assert.equal(needsHumanCheck(0.95, "provider"), false);
    assert.equal(needsHumanCheck(0.95), false);
  });
});

describe("proposal card (right column)", () => {
  it("a high-confidence allergy proposal shows the flag", () => {
    const html = renderCard(proposal("allergy", 0.97));
    assert.ok(html.includes("High confidence"));
    assert.ok(html.includes(FLAG));
  });

  it("a high-confidence medication proposal shows the flag", () => {
    const html = renderCard(proposal("medication", 0.97));
    assert.ok(html.includes("High confidence"));
    assert.ok(html.includes(FLAG));
  });

  it("an allergy proposal with no confidence score still shows the flag", () => {
    assert.ok(renderCard(proposal("allergy", null)).includes(FLAG));
  });

  it("a high-confidence diagnosis proposal does NOT gain the flag", () => {
    const html = renderCard(proposal("diagnosis", 0.97));
    assert.ok(html.includes("High confidence"));
    assert.ok(!html.includes(FLAG));
  });

  it("a low-confidence diagnosis proposal is still flagged by the threshold", () => {
    assert.ok(renderCard(proposal("diagnosis", 0.4)).includes(FLAG));
  });
});

describe("extracted-data rows (left column)", () => {
  const sections = extractionListSections("pcsp");
  const kindOf = (key: string) => sections.find((s) => s.key === key)?.kind;

  it("the Allergies and Medications sections carry their proposal kind", () => {
    assert.equal(kindOf("allergies"), "allergy");
    assert.equal(kindOf("medications"), "medication");
    assert.equal(kindOf("diagnoses"), undefined);
  });

  for (const key of ["allergies", "medications"] as const) {
    it(`high-confidence ${key} rows show the flag`, () => {
      const html = renderToStaticMarkup(
        <ItemList
          title={key}
          items={[{ title: "Entry", detail: "", confidence: 0.98 }]}
          emptyText="none"
          kind={kindOf(key)}
        />,
      );
      assert.ok(html.includes(FLAG));
    });
  }

  it("high-confidence diagnosis rows do NOT gain the flag", () => {
    const html = renderToStaticMarkup(
      <ItemList
        title="Diagnoses"
        items={[{ title: "Entry", detail: "", confidence: 0.98 }]}
        emptyText="none"
        kind={kindOf("diagnoses")}
      />,
    );
    assert.ok(!html.includes(FLAG));
  });

  it("ConfidenceNote without a kind keeps the old threshold behaviour", () => {
    assert.ok(!renderToStaticMarkup(<ConfidenceNote confidence={0.95} />).includes(FLAG));
    assert.ok(renderToStaticMarkup(<ConfidenceNote confidence={0.5} />).includes(FLAG));
    assert.equal(renderToStaticMarkup(<ConfidenceNote confidence={null} />), "");
  });
});
