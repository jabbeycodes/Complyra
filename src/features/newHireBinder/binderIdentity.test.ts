import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { misfiledCopyFor, walletCapableItem } from "./binderIdentity";
import { mergedRequestFields, binderRequestField } from "./useBinderRequests";
import {
  DEFAULT_BINDER_TEMPLATE, I9_BINDER_ITEM_KEY, binderHasI9Item, deriveBinder, withEligibilitySection,
  type BinderDocument, type BinderEvidence, type StaffBinder,
} from "../../data/newHireBinder";
import type { DocumentRequestRow } from "../candidates/documentRequests";

const doc = (itemKey: string, fileName: string, status: BinderDocument["status"] = "on_file"): BinderDocument => ({
  id: `doc-${itemKey}`, agencyId: "a", binderId: "b", staffId: "s", itemKey, fileName,
  fileSize: 10, mimeType: "application/pdf", storagePath: null, obtainedOn: null, status,
  uploadedBy: "u", uploadedByName: "HR Person", uploadedAt: "2026-12-01T10:00:00Z",
  verifiedBy: null, verifiedByName: status === "verified" ? "HR Person" : null,
  verifiedAt: status === "verified" ? "2026-12-02T10:00:00Z" : null, returnNote: null,
  updatedAt: "2026-12-01T10:00:00Z",
} as BinderDocument);

const evidence = (walletDocuments: BinderDocument[]): BinderEvidence => ({
  certificates: [], trainingProfile: null, documentAcks: [], walletDocuments, emergencyContact: null,
} as unknown as BinderEvidence);

const binder: StaffBinder = {
  id: "b", agencyId: "a", staffId: "s", sections: JSON.parse(JSON.stringify(DEFAULT_BINDER_TEMPLATE.sections)),
  createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z",
} as StaffBinder;

const license = { kind: "certificate" as const, key: "drivers-license" };

describe("T569 Form I-9 slot", () => {
  it("every binder without its own I-9 item shows one, after the hiring packet", () => {
    const sections = withEligibilitySection(binder.sections);
    const at = sections.findIndex((s) => s.key === "identity-eligibility");
    assert.equal(sections[at - 1].key, "hiring-packet");
    assert.equal(sections[at].items[0].key, I9_BINDER_ITEM_KEY);
    assert.equal(sections[at].items[0].required, false);
  });

  it("steps aside when the agency template has its own I-9 item", () => {
    const own = [{ key: "x", title: "X", items: [{ key: "form-i-9", label: "Form I-9", kind: "document" as const, matchKeys: [] }] }];
    assert.equal(binderHasI9Item(own), true);
    assert.equal(withEligibilitySection(own), own);
    assert.equal(binderHasI9Item([{ key: "x", title: "X", items: [{ key: "w4", label: "Federal W-4", kind: "document", matchKeys: [] }] }]), false);
  });

  it("is tracked, not counted: totals and % complete do not move", () => {
    const before = deriveBinder({ ...binder, sections: binder.sections }, evidence([]), "2026-12-10");
    const i9 = before.sections.find((s) => s.section.key === "identity-eligibility");
    assert.ok(i9);
    assert.equal(i9.total, 0);
    assert.equal(i9.optional, 1);
    const withFile = deriveBinder(binder, evidence([doc(I9_BINDER_ITEM_KEY, "i9.pdf", "verified")]), "2026-12-10");
    assert.equal(withFile.totalItems, before.totalItems);
    assert.equal(withFile.satisfiedItems, before.satisfiedItems);
    const row = withFile.sections.flatMap((s) => s.items).find((r) => r.item.key === I9_BINDER_ITEM_KEY);
    assert.equal(row?.status, "verified");
  });
});

describe("T569/T570 driver's license copy", () => {
  it("the license row takes a protected wallet copy; other certificate rows do not", () => {
    assert.equal(walletCapableItem(license), true);
    assert.equal(walletCapableItem({ kind: "certificate", key: "cpr-first-aid" }), false);
    assert.equal(walletCapableItem({ kind: "document", key: "mvr" }), true);
  });

  it("a license copy on file shows as awaiting verification, then verified", () => {
    const rowOf = (status: BinderDocument["status"]) => deriveBinder(binder, evidence([doc("drivers-license", "license.pdf", status)]), "2026-12-10")
      .sections.flatMap((s) => s.items).find((r) => r.item.key === "drivers-license");
    assert.equal(rowOf("on_file")?.status, "on_file");
    assert.equal(rowOf("on_file")?.satisfied, false);
    assert.equal(rowOf("verified")?.status, "verified");
    assert.equal(rowOf("verified")?.satisfied, true);
    assert.equal(rowOf("verified")?.document?.fileName, "license.pdf");
  });

  it("with nothing on file the license row says no copy, not no certificate", () => {
    const row = deriveBinder(binder, evidence([]), "2026-12-10").sections.flatMap((s) => s.items)
      .find((r) => r.item.key === "drivers-license");
    assert.equal(row?.status, "missing");
    assert.equal(row?.note, "No copy on file");
  });

  it("points out a license copy filed under another slot (the MVR)", () => {
    const mvr = doc("mvr", "rachel-drivers-license.pdf");
    assert.equal(misfiledCopyFor(license, [mvr])?.id, mvr.id);
    assert.equal(misfiledCopyFor(license, [doc("mvr", "mvr-2026.pdf")]), null);
    assert.equal(misfiledCopyFor({ kind: "certificate", key: "cpr-first-aid" }, [mvr]), null);
    assert.equal(misfiledCopyFor(license, [doc("drivers-license", "license.pdf")]), null);
  });
});

describe("T569 binder secure-link requests", () => {
  it("maps the license and I-9 rows to their request fields only", () => {
    assert.equal(binderRequestField("drivers-license")?.field, "drivers_license");
    assert.equal(binderRequestField(I9_BINDER_ITEM_KEY)?.field, "i9_documents");
    assert.equal(binderRequestField("mvr"), null);
  });

  it("a new request keeps what a still-open request asks for (one live link per application)", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const open: DocumentRequestRow = {
      id: "r1", follow_up: true, application_id: "app", expires_at: "2026-12-13T12:00:00Z",
      submitted_at: null, revoked_at: null, request_fields: { i9_documents: "required" }, issued_at: "2026-12-09T10:00:00Z",
    };
    assert.deepEqual(mergedRequestFields([open], "app", "drivers_license", now),
      { i9_documents: "required", drivers_license: "required" });
    assert.deepEqual(mergedRequestFields([{ ...open, submitted_at: "2026-12-10T10:00:00Z" }], "app", "drivers_license", now),
      { drivers_license: "required" });
  });
});
