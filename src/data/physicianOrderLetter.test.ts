/**
 * Intake Phase 3 — physician order letter: helpers, PDF, and the local
 * lifecycle (parity with supabase/tests/physician_order_requests.sql).
 *
 * Run: node --import tsx --test src/data/physicianOrderLetter.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "./seed";
import * as appTypes from "./types";
import {
  currentRequest,
  defaultLetterText,
  emptyPhysician,
  fillLetterText,
  groupLetterItems,
  itemsFromOrders,
  letterItemLine,
  mapOrderRequest,
  physicianSalutation,
  pickPhysicianContact,
  type PhysicianOrderRequest,
} from "./physicianOrderLetter";
import { buildPhysicianOrderPdf, physicianOrderFileName } from "../pdf/physicianOrderPdf";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD_VALUE };
}

async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const renewal = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  )!;
  return { s, api, individual, renewal };
}

const LETTER = defaultLetterText({ name: "Sarah Mitchell", title: "Program Manager", agencyName: "Evergreen Care" });

/* ------------------------------ helpers ------------------------------ */

test("salutation adds Dr. only when the name carries no title or credential", () => {
  assert.equal(physicianSalutation("Jordan Lee"), "Dr. Jordan Lee");
  assert.equal(physicianSalutation("Dr. Jordan Lee"), "Dr. Jordan Lee");
  assert.equal(physicianSalutation("Jordan Lee, MD"), "Jordan Lee, MD");
  assert.equal(physicianSalutation("Pat Kim DO"), "Pat Kim DO");
  assert.equal(physicianSalutation(""), "Doctor");
});

test("letter text fills placeholders", () => {
  assert.equal(
    fillLetterText("For {individual}, dear {physician}", { individual: "Ellis Hart", physician: "Dr. Lee" }),
    "For Ellis Hart, dear Dr. Lee",
  );
});

test("letter lines group in letter order and drop blanks", () => {
  const groups = groupLetterItems([
    { category: "equipment", description: "Wheelchair" },
    { category: "supply", description: "  " },
    { category: "supply", description: "Gloves", quantity: "2 boxes", frequency: "Monthly" },
  ]);
  assert.deepEqual(groups.map((g) => g.category), ["supply", "equipment"]);
  assert.equal(letterItemLine(groups[0].items[0]), "Gloves — 2 boxes · Monthly");
});

test("physician contact picker prefers a physician-like role", () => {
  const picked = pickPhysicianContact([
    { role: "Dentist", name: "A" },
    { role: "Primary care physician", name: "B" },
  ]);
  assert.equal(picked?.name, "B");
  assert.equal(pickPhysicianContact([{ role: "Case manager", name: "C" }]), null);
});

test("hosted rows map to the letter model", () => {
  const row = mapOrderRequest({
    id: "r1", agency_id: "a", individual_id: "i", status: "awaiting_signature",
    physician: { name: "Dr. Lee" }, letter: { senderName: "Sam", approvalBoxes: false },
    items: [{ category: "Supplies", description: "Wipes", order_id: "o1" }, { description: "" }],
    printed_at: "2026-12-01T10:00:00Z", created_at: "2026-12-01", updated_at: "2026-12-01",
  });
  assert.equal(row.status, "awaiting_signature");
  assert.equal(row.letter.approvalBoxes, false);
  assert.equal(row.letter.intro.length > 0, true, "default wording fills a blank intro");
  assert.deepEqual(row.items, [{ category: "supply", description: "Wipes", quantity: null, frequency: null, orderId: "o1" }]);
});

test("current letter is the open one, else the latest signed", () => {
  const base = { agencyId: "a", individualId: "i", physician: emptyPhysician(), letter: LETTER, items: [], printedAt: null, signedOn: null, signedFileId: null, signedByPhysician: null, updatedAt: "" };
  const rows: PhysicianOrderRequest[] = [
    { ...base, id: "old", status: "signed", createdAt: "2025-09-01" },
    { ...base, id: "newer", status: "signed", createdAt: "2026-09-01" },
    { ...base, id: "void", status: "void", createdAt: "2026-10-01" },
  ];
  assert.equal(currentRequest(rows)?.id, "newer");
  assert.equal(currentRequest([...rows, { ...base, id: "open", status: "draft", createdAt: "2026-11-01" }])?.id, "open");
});

/* -------------------------------- PDF -------------------------------- */

test("letter PDF prints the address block, grouped orders, boxes and signature lines", () => {
  const doc = buildPhysicianOrderPdf({
    agencyName: "Evergreen Care",
    individualName: "Ellis Hart",
    dateOfBirth: "1978-01-01",
    dmhId: "110245",
    letterDate: "2026-12-01",
    physician: { ...emptyPhysician(), name: "Jordan Lee", practice: "Family Medicine", fax: "555-0201" },
    letter: { ...LETTER, senderContact: "Evergreen Care\nOffice 555-0100" },
    items: [
      { category: "supply", description: "Vinyl gloves" },
      { category: "equipment", description: "Hoyer lift and slings" },
      { category: "diet", description: "Meals crushed" },
    ],
    requestId: "3f2a9c10-aaaa",
  });
  const text = doc.output() as string;
  for (const expected of [
    "Annual Physician Orders", "December 1, 2026", "Dr. Jordan Lee", "Family Medicine", "Fax: 555-0201",
    "Re: Ellis Hart", "DMH ID 110245", "Supplies", "Equipment", "Diet", "Hoyer lift and slings",
    "Approved", "Not approved", "Physician signature", "NPI", "Regards,", "Sarah Mitchell",
    "Office 555-0100", "Letter 3f2a9c10", "Digital record generated by Complyrer",
  ]) {
    assert.ok(text.includes(expected), `PDF includes ${expected}`);
  }
  assert.equal(doc.getNumberOfPages(), 1);
});

test("approval boxes can be turned off and long letters flow onto more pages", () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ category: "supply" as const, description: `Supply item ${i + 1}` }));
  const doc = buildPhysicianOrderPdf({
    agencyName: "Evergreen Care", individualName: "Ellis Hart", letterDate: "2026-12-01",
    physician: emptyPhysician(), letter: { ...LETTER, approvalBoxes: false }, items,
  });
  const text = doc.output() as string;
  assert.ok(!text.includes("Not approved"));
  assert.ok(text.includes("Supply item 60"));
  assert.ok(doc.getNumberOfPages() >= 2);
  assert.equal(physicianOrderFileName("Ellis Hart", "2026-12-01"), "physician-orders-Ellis-Hart-2026-12-01.pdf");
});

/* --------------------------- local lifecycle --------------------------- */

test("letter lifecycle: draft -> printed -> edited -> reprinted -> signed", async () => {
  const { s, api, individual, renewal } = await setup();
  await api.addPhysicianOrder({ individualId: individual.id, category: "supply", description: "Vinyl gloves" });
  const orders = await api.listPhysicianOrders(individual.id);

  await assert.rejects(
    api.savePhysicianOrderRequest({ requestId: null, individualId: individual.id, physician: emptyPhysician(), letter: LETTER, items: [] }),
    /at least one order/,
  );
  const draft = await api.savePhysicianOrderRequest({
    requestId: null,
    individualId: individual.id,
    physician: { ...emptyPhysician(), name: "Jordan Lee" },
    letter: LETTER,
    items: [...itemsFromOrders(orders), { category: "equipment", description: "Hoyer lift and slings" }],
  });
  assert.equal(draft.status, "draft");
  await assert.rejects(
    api.savePhysicianOrderRequest({ requestId: null, individualId: individual.id, physician: emptyPhysician(), letter: LETTER, items: [{ category: "supply", description: "Wipes" }] }),
    /already has an open letter/,
  );
  await assert.rejects(api.recordPhysicianOrderSigned(draft.id, "2026-11-20"), /Print the letter/);

  const printed = await api.markPhysicianOrderRequestPrinted(draft.id);
  assert.equal(printed.status, "awaiting_signature");
  const edited = await api.savePhysicianOrderRequest({ ...draft, requestId: draft.id, individualId: individual.id, items: [...draft.items, { category: "diet", description: "Meals crushed" }] });
  assert.equal(edited.status, "draft", "editing a printed letter returns it to draft");
  await api.markPhysicianOrderRequestPrinted(draft.id);

  // The screen files the scan as evidence first, then closes the letter.
  // Only the close may move the renewal's dates.
  const datesBefore = { last: renewal.lastUploadedOn, next: renewal.nextDueOn };
  const renewalDates = () => {
    const row = s.db.clinicalRenewals.find((r) => r.id === renewal.id)!;
    return { last: row.lastUploadedOn, next: row.nextDueOn };
  };
  await api.uploadRenewalEvidence({
    renewalId: renewal.id,
    evidenceKind: "physician_orders",
    documentTitle: "Signed physician orders 2026-11-20",
    uploadedOn: "2026-11-20",
    file: new File(["%PDF-1.4"], "signed.pdf", { type: "application/pdf" }),
    mode: "evidence",
  });
  await assert.rejects(api.recordPhysicianOrderSigned(draft.id, "2999-01-01"), /future/);
  const filedRenewal = s.db.clinicalRenewals.find((r) => r.id === renewal.id)!;
  const filed = s.db.chartFiles.find((file) => file.id === filedRenewal.fileId)!;
  filed.evidenceKind = null;
  await assert.rejects(api.recordPhysicianOrderSigned(draft.id, "2026-11-20"), /not filed as physician order evidence/);
  assert.deepEqual(renewalDates(), datesBefore, "a letter that did not close leaves the renewal due");
  filed.evidenceKind = "physician_orders";
  const signed = await api.recordPhysicianOrderSigned(draft.id, "2026-11-20");
  assert.equal(signed.status, "signed");
  assert.equal(signed.signedByPhysician, "Jordan Lee");
  assert.ok(signed.signedFileId, "the letter links the filed scan");

  const after = await api.listPhysicianOrders(individual.id);
  const active = after.filter((o) => o.status === "active");
  assert.deepEqual(
    active.map((o) => o.description).sort(),
    ["Hoyer lift and slings", "Meals crushed", "Vinyl gloves"],
    "lines added only in the letter join the order list",
  );
  assert.ok(active.every((o) => o.lastSignedOn === "2026-11-20"));
  const movedRenewal = s.db.clinicalRenewals.find((r) => r.id === renewal.id)!;
  assert.equal(movedRenewal.lastUploadedOn, "2026-11-20");
  assert.equal(movedRenewal.nextDueOn, "2027-11-20");
  assert.equal(s.db.audit.filter((row) => row.action === "renewal.renewed" && row.targetId === renewal.id).length, 1);

  await assert.rejects(api.voidPhysicianOrderRequest(draft.id), /Only an open letter/);
  const text = await api.latestPhysicianOrderLetterText();
  assert.equal(text?.senderName, "Sarah Mitchell", "new letters reuse the agency's last wording");
});

test("a printed letter cannot be recorded signed until the signed copy is filed", async () => {
  const { api, individual, renewal } = await setup();
  renewal.fileId = null;
  const draft = await api.savePhysicianOrderRequest({
    requestId: null,
    individualId: individual.id,
    physician: { ...emptyPhysician(), name: "Jordan Lee" },
    letter: LETTER,
    items: [{ category: "supply", description: "Vinyl gloves" }],
  });
  await api.markPhysicianOrderRequestPrinted(draft.id);
  await assert.rejects(api.recordPhysicianOrderSigned(draft.id, "2026-11-20"), /File the signed copy/);
  const still = (await api.listPhysicianOrderRequests(individual.id)).find((r) => r.id === draft.id)!;
  assert.equal(still.status, "awaiting_signature");
});

test("another Individual's filed copy cannot close the letter", async () => {
  const { s, api, individual, renewal } = await setup();
  const draft = await api.savePhysicianOrderRequest({
    requestId: null,
    individualId: individual.id,
    physician: { ...emptyPhysician(), name: "Jordan Lee" },
    letter: LETTER,
    items: [{ category: "supply", description: "Vinyl gloves" }],
  });
  await api.markPhysicianOrderRequestPrinted(draft.id);
  const other = s.db.individuals.find((p) => p.id !== individual.id)!;
  s.db.chartFiles.push({
    id: "other-individual-file",
    agencyId: renewal.agencyId,
    individualId: other.id,
    kind: "renewal",
    name: "signed.pdf",
    mime: "application/pdf",
    storagePath: "fixture/other-signed.pdf",
    renewalId: renewal.id,
    evidenceKind: "physician_orders",
  });
  renewal.fileId = "other-individual-file";
  await assert.rejects(api.recordPhysicianOrderSigned(draft.id, "2026-11-20"), /does not belong to this Individual/);
});

test("void frees the Individual for a new letter; DSPs cannot write letters", async () => {
  const { s, api, individual } = await setup();
  const draft = await api.savePhysicianOrderRequest({
    requestId: null, individualId: individual.id, physician: emptyPhysician(), letter: LETTER,
    items: [{ category: "supply", description: "Wipes" }],
  });
  await api.voidPhysicianOrderRequest(draft.id);
  const again = await api.savePhysicianOrderRequest({
    requestId: null, individualId: individual.id, physician: emptyPhysician(), letter: LETTER,
    items: [{ category: "supply", description: "Wipes" }],
  });
  assert.equal(again.status, "draft");
  const list = await api.listPhysicianOrderRequests(individual.id);
  assert.deepEqual(list.map((r) => r.status).sort(), ["draft", "void"]);

  const dsp = new LocalApi(s);
  await dsp.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(dsp.markPhysicianOrderRequestPrinted(again.id));
});
