/**
 * The Rights & consents page's one-row-per-Individual view model: it
 * folds the shared selectors, never re-derives a verdict, and flags a
 * row for action only when something is actually wrong.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConsentRegister, ConsentRecord } from "../../data/consents";
import { PACKET_ITEMS, PACKET_SECTIONS, type ConsentPacket } from "../../data/consentPackets";
import type { RightsPacket } from "../../data/rightsPackets";
import { consentBadge, coverageRows, requestStep, rightsBadge } from "./consentsView";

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

test("a packet filed through the link without its booklet receipt needs action and says so", () => {
  const snapshot = { individualName: "Ellis Hart", agencyName: "Ag", signerName: "Jordan Lee", effectiveOn: "2026-01-01", reviewOn: "2027-01-01", copyVersion: "v2", items: PACKET_ITEMS, healthScope: [], sections: PACKET_SECTIONS } as unknown as ConsentPacket["snapshot"];
  const linkSigner = { printedName: "Jordan Lee", authority: "Guardian", authorityOther: "", signature: "Jordan Lee", witness: "W", signedOn: "2026-11-01", accepted: true } as ConsentPacket["signer"];
  const filed = { id: "k2", individualId: "p1", status: "filed", generatedAt: "2026-11-01T00:00:00Z", sentAt: "2026-11-01T00:00:00Z", openedAt: null, signedAt: "2026-11-01T00:00:00Z", filedAt: "2026-11-01T00:00:00Z", linkExpiresAt: null, outstandingAfterDays: 7, snapshot, signer: linkSigner } as unknown as ConsentPacket;
  const now = new Date("2026-12-01T12:00:00Z");
  assert.deepEqual(requestStep(filed, now), { reached: 4, label: "Filed — Rights booklet receipt pending · corrective action required", late: true });
  const [row] = coverageRows({ register, rightsPackets: [signedRights("p1", "2026-06-01")], consentPackets: [filed], roleKey: "house_manager", today: TODAY, now });
  assert.equal(row.receiptPendingRequests, 1);
  assert.equal(row.needsAction, true);
  // The same packet filed on paper, booklet receipt inside its sections, is complete.
  const paperSigner = { ...linkSigner, sections: { booklet: { outcome: "signed", printedName: "Ellis Hart", signature: "Ellis Hart", reviewedBy: "HM", reason: "", witness: "", signedOn: "2026-11-01", checked: true } } } as unknown as ConsentPacket["signer"];
  const paperFiled = { ...filed, signer: paperSigner } as ConsentPacket;
  assert.equal(requestStep(paperFiled, now).label, "Signed paper copy filed");
  const [clean] = coverageRows({ register, rightsPackets: [signedRights("p1", "2026-06-01")], consentPackets: [paperFiled], roleKey: "house_manager", today: TODAY, now });
  assert.equal(clean.receiptPendingRequests, 0);
  assert.equal(clean.needsAction, false);
  // And once the receipt is recorded after filing, the packet is complete too.
  const corrected = { ...filed, rightsReceipt: { outcome: "unable", printedName: "Ellis Hart", signature: "", reviewedBy: "HM", reason: "Physical limitation", witness: "W", signedOn: "2026-11-02", checked: true } } as unknown as ConsentPacket;
  assert.deepEqual(requestStep(corrected, now), { reached: 4, label: "Signed through the secure link · booklet receipt added after filing", late: false });
  const [fixed] = coverageRows({ register, rightsPackets: [signedRights("p1", "2026-06-01")], consentPackets: [corrected], roleKey: "house_manager", today: TODAY, now });
  assert.equal(fixed.receiptPendingRequests, 0);
  assert.equal(fixed.needsAction, false);
});

test("a declined consent has its own badge, never Current", () => {
  assert.deepEqual(consentBadge({ kind: "declined", text: "Declined", row: null, daysUntilReview: 90 }, "dsp"), { status: "pending", label: "Declined", description: "Answered No. Permission was not given." });
});
