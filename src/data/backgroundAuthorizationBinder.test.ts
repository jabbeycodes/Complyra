/**
 * T263: the New Hire Binder's "Background authorization" item resolves to
 * the staff member's applicant cover sheet — the record itself — and the
 * readiness assembly reads the same record.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_AUTHORIZATION_ITEM_KEY,
  DEFAULT_BINDER_TEMPLATE,
  deriveBinder,
  type BackgroundAuthorizationRecord,
  type BinderDocument,
  type BinderEvidence,
  type StaffBinder,
} from "./newHireBinder";
import { assembleReadinessEvidence, readinessSharedReads, type ReadinessStore } from "./staffReadiness";

const binder: StaffBinder = {
  id: "binder-1", agencyId: "agency-1", staffId: "staff-1",
  sections: DEFAULT_BINDER_TEMPLATE.sections,
  createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z",
};

function evidence(overrides: Partial<BinderEvidence> = {}): BinderEvidence {
  return { certificates: [], trainingProfile: null, documentAcks: [], walletDocuments: [], emergencyContact: null, ...overrides };
}

const complete: BackgroundAuthorizationRecord = {
  id: "sheet-1", state: "complete", signedOn: "2026-12-13", completedAt: "2026-12-13T18:00:00Z", fcsrClockStartedOn: "2026-12-13",
};

function item(e: BinderEvidence) {
  return deriveBinder(binder, e, "2026-12-15").sections
    .flatMap((s) => s.items).find((i) => i.item.key === BACKGROUND_AUTHORIZATION_ITEM_KEY)!;
}

function walletDoc(status: BinderDocument["status"]): BinderDocument {
  return {
    id: "doc-1", agencyId: "agency-1", binderId: "binder-1", staffId: "staff-1", itemKey: BACKGROUND_AUTHORIZATION_ITEM_KEY,
    fileName: "auth.pdf", fileSize: 10, mimeType: "application/pdf", storagePath: "x", dataUrl: null, obtainedOn: null,
    status, uploadedBy: "hr-1", uploadedByName: "HR", uploadedAt: "2026-11-01T00:00:00Z", verifiedBy: null,
    verifiedByName: null, verifiedAt: null, returnNote: null, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z",
  };
}

describe("background authorization resolves to the cover sheet", () => {
  test("the default template still carries the item the sheet resolves", () => {
    assert.ok(DEFAULT_BINDER_TEMPLATE.sections.some((s) => s.items.some((i) => i.key === BACKGROUND_AUTHORIZATION_ITEM_KEY)));
  });

  test("a completed cover sheet satisfies the item, naming the signature date and FCSR clock", () => {
    const row = item(evidence({ backgroundAuthorization: complete }));
    assert.equal(row.status, "verified");
    assert.equal(row.satisfied, true);
    assert.match(row.note, /^Signed Dec 13, 2026 on the applicant cover sheet · FCSR screening clock from Dec 13, 2026$/);
  });

  test("an unfinished cover sheet shows as in progress with whose turn it is", () => {
    const row = item(evidence({ backgroundAuthorization: { ...complete, state: "hr_prefilled", signedOn: null, completedAt: null, fcsrClockStartedOn: null } }));
    assert.equal(row.status, "in_progress");
    assert.equal(row.satisfied, false);
    assert.match(row.note, /waiting on the hiring manager/);
  });

  test("a legacy wallet file still counts when there is no completed sheet", () => {
    assert.equal(item(evidence({ walletDocuments: [walletDoc("on_file")] })).status, "on_file");
    assert.equal(item(evidence({ walletDocuments: [walletDoc("on_file")], backgroundAuthorization: { ...complete, state: "created" } })).status, "on_file");
    assert.equal(item(evidence()).status, "missing");
  });

  test("other document items never read the cover sheet", () => {
    const rows = deriveBinder(binder, evidence({ backgroundAuthorization: complete }), "2026-12-15").sections.flatMap((s) => s.items);
    assert.equal(rows.find((i) => i.item.key === "fcsr-record")?.status, "missing");
  });
});

describe("readiness assembly reads the same record", () => {
  test("the store's cover sheet reaches the binder evidence and the verified documents", async () => {
    const store: ReadinessStore = {
      listReadinessRequirements: async () => [],
      getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
      listBinderDocuments: async () => [],
      getEmergencyContact: async () => null,
      listDocuments: async () => [],
      listDocumentAcks: async () => [],
      getBackgroundAuthorization: async (staffId) => (staffId === "staff-1" ? complete : null),
    };
    const assembled = await assembleReadinessEvidence(store, null, "staff-1", "dsp", readinessSharedReads(store), { binder });
    assert.equal(assembled.binderEvidence.backgroundAuthorization?.id, "sheet-1");
    assert.deepEqual(assembled.compliance.binderDocuments?.map((d) => d.itemKey), [BACKGROUND_AUTHORIZATION_ITEM_KEY]);
  });

  test("a store without cover sheets assembles exactly as before", async () => {
    const store: ReadinessStore = {
      listReadinessRequirements: async () => [],
      getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
      listBinderDocuments: async () => [],
      getEmergencyContact: async () => null,
      listDocuments: async () => [],
      listDocumentAcks: async () => [],
    };
    const assembled = await assembleReadinessEvidence(store, null, "staff-1", "dsp", readinessSharedReads(store), { binder });
    assert.equal(assembled.binderEvidence.backgroundAuthorization, null);
    assert.deepEqual(assembled.compliance.binderDocuments, []);
  });
});
