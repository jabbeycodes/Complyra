/**
 * readinessCounts.test.tsx — the counts reconciliation (T172 / T185 /
 * T189 / T193, Partner QA 2026-12-10/11 on Willow Creek):
 *
 *  - DSP seat: the donut counted 1 item (the requirement roll-up alone)
 *    while the verdict list in the SAME panel named 33 unmet items (1
 *    requirement + 32 New Hire Binder items).
 *  - HR seat: no readiness requirement applied, so the donut never
 *    rendered and the panel said "No requirements assigned — readiness is
 *    not assessed" beside a NOT READY verdict listing 34 binder items.
 *
 * The fix: ONE assigned-requirements population (readiness.items, built
 * by readinessPopulation in data/staffReadiness.ts) that the verdict
 * judges and every personal surface counts. These tests pin, for
 * representative seats, that the donut total, the list length, the
 * attention count and the verdict's reasons all derive from it — and that
 * the empty state and the donut key off the same list.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  rollupCompliance,
  type ComplianceEvidence,
  type HrReadinessRequirement,
} from "../../data/hr";
import {
  deriveBinder,
  type BinderTemplateItem,
  type StaffBinder,
} from "../../data/newHireBinder";
import {
  computeStaffReadiness,
  readinessItems,
  readinessPopulation,
  type StaffReadiness,
} from "../../data/staffReadiness";
import {
  NO_ITEMS_ASSIGNED_TEXT,
  personalComplianceSegments,
  summarizePersonalCompliance,
} from "../personalCompliance/personalCompliance";
import {
  PersonalComplianceCardView,
  PersonalComplianceStripView,
} from "../personalCompliance/PersonalComplianceCard";
import type { PersonalComplianceState } from "../personalCompliance/usePersonalCompliance";
import { MobileComplianceCardView } from "../mobile/MobileComplianceCard";
import { MobileComplianceBandPersonal } from "../mobile/MobileComplianceBand";

const AGENCY = "agency-counts";
const NOW = "2026-12-11T15:00:00.000Z";
const TODAY = "2026-12-11";
const noop = () => {};

const CPR_REQUIREMENT: HrReadinessRequirement = {
  id: "req-cpr",
  agencyId: AGENCY,
  key: "CPR",
  label: "CPR certification",
  kind: "certificate",
  dueEveryDays: null,
  requiredRoleKeys: [],
  active: true,
};

const NO_EVIDENCE: ComplianceEvidence = {
  certs: [],
  trainings: [],
  delegations: [],
  docAcks: [],
};

/** `count` required wallet documents, plus a CPR certificate item when asked. */
function binderFor(staffId: string, count: number, opts: { cprItem?: boolean; extras?: BinderTemplateItem[] } = {}): StaffBinder {
  const items: BinderTemplateItem[] = [];
  if (opts.cprItem) {
    items.push({ key: "cpr-card", label: "CPR card", kind: "certificate", matchKeys: ["CPR"] });
  }
  for (let i = 1; i <= count; i += 1) {
    items.push({ key: `doc-${i}`, label: `Hiring document ${i}`, kind: "document", matchKeys: [] });
  }
  items.push(...(opts.extras ?? []));
  return {
    id: `binder-${staffId}`,
    agencyId: AGENCY,
    staffId,
    sections: [{ key: "hiring", title: "Hiring packet", items }],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function readinessFor(input: {
  staffId: string;
  roleKey: string;
  requirements: HrReadinessRequirement[];
  binder: StaffBinder | null;
  certs?: ComplianceEvidence["certs"];
}): StaffReadiness {
  const evidence = { ...NO_EVIDENCE, certs: input.certs ?? [] };
  const rollup = rollupCompliance(input.staffId, input.roleKey, input.requirements, evidence, NOW);
  const derived = input.binder
    ? deriveBinder(
        input.binder,
        {
          certificates: evidence.certs.map((c) => ({ certName: c.name, expiresOn: c.expiresOn })),
          trainingProfile: null,
          documentAcks: [],
          walletDocuments: [],
          emergencyContact: null,
        },
        TODAY,
      )
    : null;
  return computeStaffReadiness({ staffId: input.staffId, requirements: rollup, binder: derived });
}

function stateFor(readiness: StaffReadiness): PersonalComplianceState {
  const items = readinessItems(readiness);
  return { loading: false, error: "", items, summary: summarizePersonalCompliance(items), readiness };
}

/** The verdict reasons that name a record (not the "not assessed" note). */
function recordReasonIds(readiness: StaffReadiness): string[] {
  return readiness.reasons.filter((r) => r.source !== "assessment").map((r) => r.id);
}

/** A population item's id in the verdict's reason-id grammar. */
function reasonIdOf(item: { source: string; requirement: { id: string } }): string {
  return item.source === "requirement" ? `requirement:${item.requirement.id}` : item.requirement.id;
}

// Tommy-shaped DSP: the CPR requirement is unmet AND the binder carries a
// CPR card item (the same record, folded) plus 32 unmet hiring documents.
const DSP = readinessFor({
  staffId: "dsp-1",
  roleKey: "dsp",
  requirements: [CPR_REQUIREMENT],
  binder: binderFor("dsp-1", 32, { cprItem: true }),
});

// Sofia-shaped HR seat: no readiness requirement applies to the role, the
// binder carries 34 unmet required items.
const HR = readinessFor({
  staffId: "hr-1",
  roleKey: "hr",
  requirements: [{ ...CPR_REQUIREMENT, requiredRoleKeys: ["dsp"] }],
  binder: binderFor("hr-1", 34),
});

// A genuinely empty seat: nothing applies, no binder items.
const EMPTY = readinessFor({ staffId: "new-1", roleKey: "hr", requirements: [], binder: binderFor("new-1", 0) });

describe("one assigned-requirements population (T172)", () => {
  test("DSP: donut total, list length and the verdict's reasons are the same 33 items", () => {
    const items = readinessItems(DSP);
    assert.equal(DSP.requirements.length, 1, "the roll-up alone is the old '1 item' donut");
    assert.equal(items.length, 33);
    const summary = summarizePersonalCompliance(items);
    assert.equal(summary.total, 33);
    assert.equal(
      personalComplianceSegments(summary).reduce((n, s) => n + s.count, 0),
      33,
      "donut segments add up to the list",
    );
    assert.equal(summary.missingOrExpired, 33);
    assert.equal(summary.attentionCount, 33);
    // The verdict names exactly the unmet items of the population, in order.
    assert.deepEqual(
      recordReasonIds(DSP),
      items.filter((i) => i.status === "missing_or_expired").map(reasonIdOf),
    );
    assert.equal(DSP.verdict, "not_ready");
    // The CPR card and the CPR requirement are one record, counted once.
    assert.equal(items.filter((i) => /CPR/.test(i.requirement.label)).length, 1);
  });

  test("HR: 34 binder items are the population — never 'No requirements assigned'", () => {
    const items = readinessItems(HR);
    assert.equal(HR.requirements.length, 0, "no readiness requirement applies to HR");
    assert.equal(items.length, 34);
    assert.ok(items.every((i) => i.source === "binder"));
    assert.equal(summarizePersonalCompliance(items).total, 34);
    assert.deepEqual(recordReasonIds(HR), items.map(reasonIdOf));
    assert.ok(!HR.reasons.some((r) => r.id === "unassessed"), "assessed: the binder applies");
  });

  test("genuinely empty seat: empty population, not-assessed verdict, zero total", () => {
    assert.equal(readinessItems(EMPTY).length, 0);
    assert.equal(EMPTY.verdict, "not_ready");
    assert.deepEqual(EMPTY.reasons.map((r) => r.id), ["unassessed"]);
    assert.equal(summarizePersonalCompliance(readinessItems(EMPTY)).total, 0);
  });

  test("fold rules: met binder record folds into its requirement; an unmet one beside a met requirement stays", () => {
    const cert = { key: "CPR", name: "CPR & First Aid", expiresOn: "2027-12-01" };
    const met = readinessFor({
      staffId: "s-met",
      roleKey: "dsp",
      requirements: [CPR_REQUIREMENT],
      binder: binderFor("s-met", 0, { cprItem: true }),
      certs: [cert],
    });
    assert.deepEqual(readinessItems(met).map((i) => [i.requirement.id, i.status]), [["req-cpr", "complete"]]);
    assert.equal(met.verdict, "ready");

    // A binder certificate item the requirement does not satisfy (different
    // name) is its own record: both the verdict and the population name it.
    const other = readinessFor({
      staffId: "s-other",
      roleKey: "dsp",
      requirements: [CPR_REQUIREMENT],
      binder: binderFor("s-other", 0, {
        extras: [{ key: "tb-test", label: "TB test", kind: "certificate", matchKeys: ["Tuberculosis screening"] }],
      }),
      certs: [cert],
    });
    const items = readinessItems(other);
    assert.deepEqual(items.map((i) => i.requirement.id), ["req-cpr", "binder:tb-test"]);
    assert.deepEqual(recordReasonIds(other), ["binder:tb-test"]);
  });

  test("optional and informational binder items are never counted", () => {
    const r = readinessFor({
      staffId: "s-opt",
      roleKey: "dsp",
      requirements: [],
      binder: binderFor("s-opt", 1, {
        extras: [
          { key: "optional", label: "Optional", kind: "document", matchKeys: [], required: false },
          { key: "records", label: "File records", kind: "records", matchKeys: [] },
        ],
      }),
    });
    assert.deepEqual(readinessItems(r).map((i) => i.requirement.id), ["binder:doc-1"]);
  });

  test("readinessItems rebuilds the population for readiness objects without `items`", () => {
    const { items: _drop, ...legacy } = DSP;
    void _drop;
    assert.deepEqual(
      readinessItems(legacy as StaffReadiness).map((i) => i.requirement.id),
      readinessPopulation(DSP.requirements, DSP.binder).map((i) => i.requirement.id),
    );
  });
});

describe("personal surfaces count the population (T185 / T189 / T193)", () => {
  test("DSP: Overview card, strip, mobile card and band all say 0 of 33", () => {
    const state = stateFor(DSP);
    const card = renderToStaticMarkup(<PersonalComplianceCardView state={state} onView={noop} />);
    assert.match(card, /0 of 33 complete/);
    assert.match(card, /Missing or expired 33 \(100%\)/, "donut legend counts the same 33");
    assert.doesNotMatch(card, /No requirements assigned|No readiness requirement or New Hire Binder item/);
    const strip = renderToStaticMarkup(<PersonalComplianceStripView state={state} onView={noop} />);
    assert.match(strip, /0 of 33 complete/);
    assert.match(strip, /status-mix/);
    const mobile = renderToStaticMarkup(<MobileComplianceCardView state={state} onOpen={noop} />);
    assert.match(mobile, /0 of 33 complete · 33 need attention/);
    assert.match(mobile, /\+32 more/, "verdict line and count agree: 1 named + 32 more = 33");
    const band = renderToStaticMarkup(<MobileComplianceBandPersonal state={state} onOpen={noop} />);
    assert.match(band, /0 of 33 complete/);
  });

  test("HR (T193): NOT READY + 34 items never sits beside 'No requirements assigned'; the donut renders", () => {
    const state = stateFor(HR);
    for (const html of [
      renderToStaticMarkup(<PersonalComplianceCardView state={state} onView={noop} />),
      renderToStaticMarkup(<PersonalComplianceStripView state={state} onView={noop} />),
      renderToStaticMarkup(<MobileComplianceBandPersonal state={state} onOpen={noop} />),
    ]) {
      assert.match(html, /NOT READY|0 of 34 complete/);
      assert.match(html, /0 of 34 complete/);
      assert.match(html, /status-mix/, "the donut renders for the HR seat");
      assert.doesNotMatch(html, /No requirements assigned/);
      assert.doesNotMatch(html, /readiness is not assessed/i);
    }
  });

  test("genuinely empty seat: empty ring + the not-assessed copy, from the same list", () => {
    const state = stateFor(EMPTY);
    const card = renderToStaticMarkup(<PersonalComplianceCardView state={state} onView={noop} />);
    assert.ok(card.includes(NO_ITEMS_ASSIGNED_TEXT));
    assert.match(card, /status-mix/, "the donut is an empty ring, not absent");
    assert.match(card, /Current 0 \(0%\)/);
    const band = renderToStaticMarkup(<MobileComplianceBandPersonal state={state} onOpen={noop} />);
    assert.ok(band.includes(NO_ITEMS_ASSIGNED_TEXT));
    assert.match(band, /status-mix/);
  });
});
