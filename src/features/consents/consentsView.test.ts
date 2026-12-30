/**
 * The Rights & consents page's one-row-per-Individual view model: it
 * folds the shared selectors, never re-derives a verdict, and flags a
 * row for action only when something is actually wrong.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConsentRegister, ConsentRecord } from "../../data/consents";
import type { ConsentPacket } from "../../data/consentPackets";
import type { RightsPacket } from "../../data/rightsPackets";
import { consentBadge, coverageRows, coverageSummary, requestStep, rightsBadge } from "./consentsView";

const TODAY = "2026-12-01";

function consent(id: string, individualId: string, typeId: string, reviewOn: string): ConsentRecord {
  return {
    id, individualId, typeId, covers: "x", giver: "individual", giverName: "A", relationship: "Self",
    signedOn: "2026-01-01", effectiveOn: "2026-01-01", reviewOn, supersedesId: null,
    agencyId: "ag", createdBy: "u", createdAt: "2026-01-01T00:00:00Z", activatedBy: "u", activatedAt: "2026-01-01T00:00:00Z",
  };
}

const register: ConsentRegister = {
  types: [
    { id: "service", label: "Service consent", required: true, medication: false },
    { id: "media", label: "Photo/media release", required: true, medication: false },
    { id: "other", label: "Other", required: false, medication: false },
  ],
  records: [
    consent("c1", "p1", "service", "2027-06-01"),
    consent("c2", "p1", "media", "2027-07-01"),
    consent("c3", "p2", "service", "2026-12-10"),
  ],
  revocations: [],
  individuals: [
    { id: "p1", agencyId: "ag", siteId: "s1", fullName: "Ellis Hart" },
    { id: "p2", agencyId: "ag", siteId: "s1", fullName: "Morgan Pruitt" },
  ],
};

const signedRights = (individualId: string, packetOn: string): RightsPacket => ({
  id: `r-${individualId}`, individualId, status: "signed", packetOn, signerName: "A", createdAt: `${packetOn}T00:00:00Z`,
  reviewedBy: "HM", signer: { printedName: "A", authority: "Self", authorityOther: "", signature: "A", witness: "W", accepted: true },
} as unknown as RightsPacket);

test("a fully current Individual needs no action and reports the earliest renewal", () => {
  const [ellis] = coverageRows({ register, rightsPackets: [signedRights("p1", "2026-06-01")], consentPackets: [], roleKey: "house_manager", today: TODAY });
  assert.equal(ellis.currentCount, 2);
  assert.equal(ellis.requiredCount, 2);
  assert.deepEqual(ellis.problems, []);
  assert.equal(ellis.needsAction, false);
  assert.equal(ellis.nextRenewal, "2027-06-01");
});

test("T798: the summary's two groups add up to everyone; an up-to-date person with a renewal due is named as part of the second", () => {
  const people = [
    { requiredCount: 2, currentCount: 2, needsAction: false, rights: { kind: "signed_current" } },
    { requiredCount: 2, currentCount: 2, needsAction: true, rights: { kind: "signed_current" } }, // a consent expires soon
    { requiredCount: 2, currentCount: 1, needsAction: true, rights: { kind: "signed_current" } },
    { requiredCount: 2, currentCount: 2, needsAction: true, rights: { kind: "never_signed" } },
  ] as Parameters<typeof coverageSummary>[0];
  const summary = coverageSummary(people);
  assert.deepEqual(summary, { total: 4, noAction: 1, needAction: 3, dueSoonOnly: 1 });
  assert.equal(summary.noAction + summary.needAction, summary.total);
});

test("missing and expiring required consents are listed worst first; optional types never count", () => {
  const [, morgan] = coverageRows({ register, rightsPackets: [], consentPackets: [], roleKey: "house_manager", today: TODAY });
  assert.equal(morgan.currentCount, 1);
  assert.deepEqual(morgan.problems.map((p) => [p.typeId, p.badge.status]), [["media", "missing"], ["service", "expiring"]]);
  assert.equal(morgan.problems[1].badge.label, "Expires in 9 days");
  assert.equal(morgan.rightsBadge?.label, "Not yet signed");
  assert.equal(morgan.needsAction, true);
});

test("an unloaded rights list renders no verdict rather than 'Not yet signed'", () => {
  const [ellis] = coverageRows({ register, rightsPackets: null, consentPackets: null, roleKey: "house_manager", today: TODAY });
  assert.equal(ellis.rightsBadge, null);
});

test("DSPs never read the word Missing", () => {
  const badge = consentBadge({ kind: "missing", text: "Missing", row: null, daysUntilReview: null }, "dsp");
  assert.equal(badge?.label, "None active");
  assert.equal(consentBadge({ kind: "unknown", text: null, row: null, daysUntilReview: null }, "dsp"), null);
});

test("an awaiting rights packet reads as pending, not missing", () => {
  const badge = rightsBadge({ kind: "never_signed", text: "Not yet signed", packet: { id: "x" } as RightsPacket, renewal: null });
  assert.deepEqual(badge, { status: "pending", label: "Awaiting signature" });
});

test("signature request progress follows the packet's own timestamps", () => {
  const base = { id: "k", status: "sent", generatedAt: "2026-11-01T00:00:00Z", sentAt: "2026-11-01T00:00:00Z", openedAt: null, signedAt: null, filedAt: null, linkExpiresAt: "2026-12-30T00:00:00Z", outstandingAfterDays: 7 } as unknown as ConsentPacket;
  const now = new Date("2026-12-01T12:00:00Z");
  assert.deepEqual(requestStep(base, now), { reached: 2, label: "Unsigned — follow up", late: true });
  assert.equal(requestStep({ ...base, openedAt: "2026-11-02T00:00:00Z" } as ConsentPacket, new Date("2026-11-03T00:00:00Z")).label, "Opened by signer");
  assert.equal(requestStep({ ...base, status: "filed", signedAt: "x", filedAt: "x" } as ConsentPacket, now).label, "Signed paper copy filed");
  const openRows = coverageRows({ register, rightsPackets: [], consentPackets: [{ ...base, individualId: "p1" } as ConsentPacket], roleKey: "house_manager", today: TODAY, now });
  assert.equal(openRows[0].outstandingRequests, 1);
  assert.equal(openRows[0].needsAction, true);
});

test("a declined consent is answered, named, and not a problem until its review window", () => {
  const rowsFor = (reviewOn: string) => coverageRows({
    register: { ...register, records: [consent("c1", "p1", "service", "2027-06-01"), { ...consent("c2", "p1", "media", reviewOn), outcome: "no" }] },
    rightsPackets: [signedRights("p1", "2026-06-01")], consentPackets: [], roleKey: "house_manager", today: TODAY,
  })[0];
  const far = rowsFor("2027-03-01");
  assert.equal(far.currentCount, 2);
  assert.deepEqual(far.declined, ["Photo/media release"]);
  assert.deepEqual(far.problems, []);
  assert.equal(far.needsAction, false);
  assert.equal(far.nextRenewal, "2027-03-01");
  const near = rowsFor("2026-12-10");
  assert.deepEqual(near.declined, ["Photo/media release"]);
  assert.deepEqual(near.problems.map((p) => p.badge), [{ status: "expiring", label: "Expires in 9 days" }]);
  assert.equal(near.needsAction, true);
});

test("a declined consent has its own badge, never Current", () => {
  assert.deepEqual(consentBadge({ kind: "declined", text: "Declined", row: null, daysUntilReview: 90 }, "dsp"), { status: "pending", label: "Declined", description: "Answered No. Permission was not given." });
});

test("DSP view: unavailable packet data never marks a current Individual as needing action over Rights", () => {
  // Regression for PR #323: the DSP coverage path cannot read rights packets,
  // so it passes null. A fully current Individual must not be flagged
  // needsAction, and no Rights verdict may be rendered from the DSP view.
  const [ellis] = coverageRows({ register, rightsPackets: null, consentPackets: null, roleKey: "dsp", today: TODAY });
  assert.equal(ellis.currentCount, 2);
  assert.equal(ellis.requiredCount, 2);
  assert.deepEqual(ellis.problems, []);
  assert.equal(ellis.rightsBadge, null);
  assert.equal(ellis.needsAction, false);
});

test("a role that can read packets still sees the true never-signed Rights status", () => {
  // Same register as the DSP case, but the packet list actually loaded and is
  // empty: Rights alone must flag the otherwise-current Individual.
  const [ellis] = coverageRows({ register, rightsPackets: [], consentPackets: [], roleKey: "house_manager", today: TODAY });
  assert.equal(ellis.currentCount, 2);
  assert.deepEqual(ellis.problems, []);
  assert.equal(ellis.rightsBadge?.label, "Not yet signed");
  assert.equal(ellis.needsAction, true);
});
