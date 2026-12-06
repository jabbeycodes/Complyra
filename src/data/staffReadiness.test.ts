/**
 * staffReadiness.test.ts — the ONE readiness engine (HR P0, verified live
 * 2026-12-04: H-17 no verdict anywhere, H-18 verification propagated
 * nowhere, H-19 the self-view contradicted HR's record).
 *
 * Pure verdict rules, the shared evidence assembly, the requirement
 * roll-up reading HR-verified binder documents, and the store-level
 * readiness signal that drives in-session propagation. Surface-level
 * regressions (every surface shows the same verdict) live in
 * src/features/readiness/readinessSurfaces.test.tsx.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  rollupCompliance,
  type ComplianceEvidence,
  type HrReadinessRequirement,
} from "./hr";
import { createHrStore } from "./hrStore";
import type {
  BinderDocument,
  BinderTemplateSection,
  StaffBinder,
} from "./newHireBinder";
import { readinessRevision, subscribeReadiness } from "./readinessSignal";
import {
  BINDER_UNAVAILABLE_REASON,
  NOT_ASSESSED_REASON,
  canReadStaffReadiness,
  computeStaffReadiness,
  loadStaffReadiness,
  mergeCertificateEvidence,
  readinessSharedReads,
  readinessSummaryText,
  type ReadinessApi,
  type ReadinessStore,
} from "./staffReadiness";
import type { StaffCertificate } from "./types";

const AGENCY = "agency-readiness-test";
const STAFF = "staff-readiness-1";
const NOW = "2026-12-05T15:00:00.000Z";
const TODAY = "2026-12-05";
const CLOCK = { nowIso: NOW, today: TODAY };

function requirement(
  patch: Partial<HrReadinessRequirement> & Pick<HrReadinessRequirement, "id" | "key" | "label" | "kind">,
): HrReadinessRequirement {
  return {
    agencyId: AGENCY,
    dueEveryDays: null,
    requiredRoleKeys: [],
    active: true,
    ...patch,
  };
}

const SECTIONS: BinderTemplateSection[] = [
  {
    key: "hiring",
    title: "Hiring packet",
    items: [
      { key: "resume", label: "Resume", kind: "document", matchKeys: [] },
      { key: "offer-letter", label: "Offer letter", kind: "document", matchKeys: [], required: false },
    ],
  },
  {
    key: "certs",
    title: "Certifications",
    items: [
      { key: "cpr-first-aid", label: "CPR & First Aid", kind: "certificate", matchKeys: ["CPR", "First Aid"] },
    ],
  },
];

function binder(staffId = STAFF, sections = SECTIONS): StaffBinder {
  return {
    id: `binder-${staffId}`,
    agencyId: AGENCY,
    staffId,
    sections,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function walletDoc(itemKey: string, status: BinderDocument["status"]): BinderDocument {
  return {
    id: `doc-${itemKey}`,
    agencyId: AGENCY,
    binderId: `binder-${STAFF}`,
    staffId: STAFF,
    itemKey,
    fileName: `${itemKey}.pdf`,
    fileSize: 10,
    mimeType: "application/pdf",
    storagePath: null,
    dataUrl: null,
    obtainedOn: null,
    status,
    uploadedBy: STAFF,
    uploadedByName: "Staff member",
    uploadedAt: "2026-12-02T10:00:00.000Z",
    verifiedBy: status === "verified" ? "hr-1" : null,
    verifiedByName: status === "verified" ? "HR" : null,
    verifiedAt: status === "verified" ? "2026-12-03T10:00:00.000Z" : null,
    returnNote: null,
    createdAt: "2026-12-02T10:00:00.000Z",
    updatedAt: "2026-12-03T10:00:00.000Z",
  };
}

function cert(certName: string, expiresOn: string): StaffCertificate {
  return {
    id: `cert-${certName}`,
    agencyId: AGENCY,
    userId: STAFF,
    certName,
    issuedOn: "2026-01-01",
    expiresOn,
    filePath: null,
    fileName: null,
    enteredBy: "hr-1",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/**
 * One shared record store, the way the hosted database is one store for
 * every viewer: HR's writes and the staff member's reads hit the same
 * rows. The HR projection (getComplianceEvidence) deliberately returns NO
 * certificates — the pre-fix self-view situation (RLS hid the rows).
 */
function fakeWorld(opts: {
  requirements?: HrReadinessRequirement[];
  wallet?: BinderDocument[];
  binderRow?: StaffBinder | null;
  certificates?: StaffCertificate[];
}) {
  const wallet = opts.wallet ?? [];
  const store: ReadinessStore = {
    listReadinessRequirements: async () => opts.requirements ?? [],
    getComplianceEvidence: async (): Promise<ComplianceEvidence> => ({
      certs: [],
      trainings: [],
      delegations: [],
      docAcks: [],
    }),
    listBinderDocuments: async (staffId) => wallet.filter((d) => d.staffId === staffId),
    getEmergencyContact: async () => null,
    listDocuments: async () => [],
    listDocumentAcks: async () => [],
    peekBinder: async (staffId) => {
      if (opts.binderRow === null) throw new Error("binder unavailable");
      return opts.binderRow ?? binder(staffId);
    },
  };
  const api: ReadinessApi = {
    listCertificates: async (userId) => (opts.certificates ?? []).filter((c) => c.userId === userId),
    getStaffTrainingProfile: async () => {
      throw new Error("no training profile in this world");
    },
  };
  return { store, api, wallet };
}

async function verdictFor(world: ReturnType<typeof fakeWorld>, roleKey = "dsp") {
  return loadStaffReadiness(
    world.store,
    world.api,
    { userId: STAFF, roleKey },
    readinessSharedReads(world.store),
    CLOCK,
  );
}

describe("verdict rules (computeStaffReadiness)", () => {
  test("an unmet requirement is NOT READY with that requirement named as the reason", () => {
    const rollup = rollupCompliance(
      STAFF,
      "dsp",
      [requirement({ id: "req-cpr", key: "CPR", label: "CPR certification", kind: "certificate" })],
      { certs: [], trainings: [], delegations: [], docAcks: [] },
      NOW,
    );
    const result = computeStaffReadiness({ staffId: STAFF, requirements: rollup, binder: null });
    assert.equal(result.verdict, "not_ready");
    assert.equal(result.reasons.length, 1);
    assert.equal(result.reasons[0].label, "CPR certification");
    assert.equal(result.reasons[0].id, "requirement:req-cpr");
    assert.match(readinessSummaryText(result), /^NOT READY: CPR certification — No evidence on file/);
  });

  test("a due-soon requirement is still READY (current today)", () => {
    const rollup = rollupCompliance(
      STAFF,
      "dsp",
      [requirement({ id: "req-cpr", key: "CPR", label: "CPR certification", kind: "certificate" })],
      { certs: [{ key: "CPR", name: "CPR", expiresOn: "2026-12-20" }], trainings: [], delegations: [], docAcks: [] },
      NOW,
    );
    assert.equal(rollup[0].status, "due_soon");
    const result = computeStaffReadiness({ staffId: STAFF, requirements: rollup, binder: null });
    assert.equal(result.verdict, "ready");
    assert.deepEqual(result.reasons, []);
  });

  test("nothing assessed is never a pass", () => {
    const result = computeStaffReadiness({ staffId: STAFF, requirements: [], binder: null });
    assert.equal(result.verdict, "not_ready");
    assert.deepEqual(result.reasons, [NOT_ASSESSED_REASON]);
  });

  test("an unreadable binder is never a pass", () => {
    const result = computeStaffReadiness({
      staffId: STAFF,
      requirements: [],
      binder: null,
      binderUnavailable: true,
    });
    assert.equal(result.verdict, "not_ready");
    assert.deepEqual(result.reasons, [BINDER_UNAVAILABLE_REASON]);
  });

  test("role-scoped requirements another role holds never count", async () => {
    const world = fakeWorld({
      requirements: [
        requirement({ id: "req-rn", key: "RN license", label: "RN license", kind: "certificate", requiredRoleKeys: ["nurse"] }),
      ],
      wallet: [walletDoc("resume", "verified")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const result = await verdictFor(world, "dsp");
    assert.equal(result.verdict, "ready");
  });
});

describe("binder records feed the verdict (H-17/H-18)", () => {
  test("a required binder document awaiting HR verification is NOT READY, named", async () => {
    const world = fakeWorld({
      wallet: [walletDoc("resume", "on_file")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const result = await verdictFor(world);
    assert.equal(result.verdict, "not_ready");
    assert.deepEqual(
      result.reasons.map((r) => [r.id, r.label, r.detail]),
      [["binder:resume", "Resume", "Uploaded — awaiting HR verification"]],
    );
  });

  test("HR verifying the document flips the verdict to READY", async () => {
    const world = fakeWorld({
      wallet: [walletDoc("resume", "on_file")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    assert.equal((await verdictFor(world)).verdict, "not_ready");
    world.wallet[0] = walletDoc("resume", "verified");
    const after = await verdictFor(world);
    assert.equal(after.verdict, "ready");
    assert.deepEqual(after.reasons, []);
  });

  test("optional binder items never count against the verdict", async () => {
    // offer-letter is optional and missing; only the required items count.
    const world = fakeWorld({
      wallet: [walletDoc("resume", "verified")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const result = await verdictFor(world);
    assert.equal(result.verdict, "ready");
  });

  test("a returned document is NOT READY with HR's note as the reason", async () => {
    const returned = { ...walletDoc("resume", "returned"), returnNote: "Unsigned copy" };
    const world = fakeWorld({
      wallet: [returned],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const result = await verdictFor(world);
    assert.equal(result.verdict, "not_ready");
    assert.equal(result.reasons[0].detail, "Sent back by HR: Unsigned copy");
  });

  test("a binder gap and an unmet requirement naming the same certificate are one reason", async () => {
    const world = fakeWorld({
      requirements: [requirement({ id: "req-cpr", key: "CPR", label: "CPR certification", kind: "certificate" })],
      wallet: [walletDoc("resume", "verified")],
    });
    const result = await verdictFor(world);
    assert.deepEqual(result.reasons.map((r) => r.id), ["requirement:req-cpr"]);
  });

  test("a document requirement is satisfied by HR's binder verification (Team Compliance cell flips)", async () => {
    const world = fakeWorld({
      requirements: [requirement({ id: "req-resume", key: "Resume", label: "Resume on file", kind: "document" })],
      wallet: [walletDoc("resume", "on_file")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const before = await verdictFor(world);
    assert.equal(before.requirements[0].status, "missing_or_expired");
    assert.deepEqual(before.reasons.map((r) => r.label), ["Resume on file", "Resume"]);
    world.wallet[0] = walletDoc("resume", "verified");
    const after = await verdictFor(world);
    assert.equal(after.requirements[0].status, "complete");
    assert.match(after.requirements[0].evidenceNote ?? "", /verified by HR/);
    assert.equal(after.verdict, "ready");
  });

  test("an unverified upload never satisfies a document requirement", () => {
    const rollup = rollupCompliance(
      STAFF,
      "dsp",
      [requirement({ id: "req-resume", key: "Resume", label: "Resume on file", kind: "document" })],
      { certs: [], trainings: [], delegations: [], docAcks: [], binderDocuments: [] },
      NOW,
    );
    assert.equal(rollup[0].status, "missing_or_expired");
  });
});

describe("HR-entered records reach the self-view (H-19)", () => {
  test("a certificate HR entered satisfies the requirement even when the HR projection is empty", async () => {
    const world = fakeWorld({
      requirements: [requirement({ id: "req-cpr", key: "CPR", label: "CPR certification", kind: "certificate" })],
      wallet: [walletDoc("resume", "verified")],
      certificates: [cert("CPR & First Aid", "2027-12-01")],
    });
    const result = await verdictFor(world);
    assert.equal(result.requirements[0].status, "complete");
    assert.match(result.requirements[0].evidenceNote ?? "", /CPR & First Aid — current through 2027-12-01/);
    const cprItem = result.binder?.sections
      .flatMap((s) => s.items)
      .find((i) => i.item.key === "cpr-first-aid");
    assert.equal(cprItem?.status, "on_file");
    assert.equal(result.verdict, "ready");
  });

  test("an expired HR-entered certificate is NOT READY with the expiry named", async () => {
    const world = fakeWorld({
      requirements: [requirement({ id: "req-cpr", key: "CPR", label: "CPR certification", kind: "certificate" })],
      wallet: [walletDoc("resume", "verified")],
      certificates: [cert("CPR & First Aid", "2026-11-01")],
    });
    const result = await verdictFor(world);
    assert.equal(result.verdict, "not_ready");
    assert.equal(result.reasons[0].label, "CPR certification");
    assert.match(result.reasons[0].detail, /expired 2026-11-01/);
  });

  test("mergeCertificateEvidence keeps one row per record and adds the missing ones", () => {
    const merged = mergeCertificateEvidence(
      { certs: [{ key: "CPR", name: "CPR", expiresOn: "2027-01-01" }], trainings: [], delegations: [], docAcks: [] },
      [cert("CPR", "2027-01-01"), cert("Insulin", "2027-06-01")],
    );
    assert.deepEqual(merged.certs.map((c) => c.name), ["CPR", "Insulin"]);
  });
});

describe("store-level propagation signal (H-18)", () => {
  test("HR verification through the real store signals every readiness surface", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: STAFF });
    const doc = await store.uploadBinderDocument({
      staffId: STAFF,
      itemKey: "resume",
      file: new File(["%PDF-1.4 fake"], "resume.pdf", { type: "application/pdf" }),
      uploaderName: "Staff member",
    });
    let signals = 0;
    const off = subscribeReadiness(() => {
      signals += 1;
    });
    const before = readinessRevision();
    await store.verifyBinderDocument(doc.id, "HR reviewer");
    off();
    assert.equal(signals, 1);
    assert.equal(readinessRevision(), before + 1);
  });

  test("reads never signal", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: STAFF });
    const before = readinessRevision();
    await store.listBinderDocuments(STAFF);
    await store.listReadinessRequirements();
    assert.equal(readinessRevision(), before);
  });

  test("peekBinder never opens a binder as a side effect", async () => {
    const store = createHrStore({ agencyId: `${AGENCY}-peek`, userId: "viewer-1" });
    const peeked = await store.peekBinder("staff-never-opened", "dsp");
    assert.equal(peeked.id, "");
    assert.ok(peeked.sections.length > 0);
    assert.deepEqual(await store.listBinders(), []);
  });
});

describe("who sees a verdict (never a fabricated one)", () => {
  const viewer = (roleKey: string, permissions: Record<string, boolean> = {}) =>
    ({ userId: "viewer", roleKey, role: roleKey, permissions }) as unknown as Parameters<
      typeof canReadStaffReadiness
    >[0];

  test("everyone reads their own verdict", () => {
    assert.equal(canReadStaffReadiness(viewer("dsp"), "viewer"), true);
  });

  test("agency-wide binder readers and team viewers read colleagues' verdicts", () => {
    for (const role of ["hr", "administrator", "auditor", "compliance_admin"]) {
      assert.equal(canReadStaffReadiness(viewer(role), STAFF), true, role);
    }
    assert.equal(canReadStaffReadiness(viewer("house_manager", { "hub.view_team": true }), STAFF), true);
  });

  test("a viewer who cannot read a colleague's binder gets no verdict for them", () => {
    assert.equal(canReadStaffReadiness(viewer("dsp", { "hub.view_team": false }), STAFF), false);
  });
});
