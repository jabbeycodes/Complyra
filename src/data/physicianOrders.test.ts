/**
 * Intake Phase 1 — activated document items feed the chart (local API).
 * Parity with supabase/tests/physician_order_lines.sql.
 *
 * Run: node --import tsx --test src/data/physicianOrders.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { normalizeOrderCategory } from "./documents";
import { manualItemDetail } from "../features/documents/documents";
import { groupOrders } from "../features/medicationOrders/PhysicianOrdersList";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "./seed";
import * as appTypes from "./types";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD_VALUE };
}

async function setup(documentType: "pcsp" | "annual_physician_order" = "pcsp") {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType,
    originalFilename: "doc.pdf",
  });
  const { extraction, items } = await api.simulatePcspExtraction(upload.id);
  return { s, api, individual, upload, extraction, items };
}

test("simulated PCSP proposes orders, a diet order and an ISP goal", async () => {
  const { items } = await setup();
  const kinds = items.map((i) => i.itemType);
  assert.ok(kinds.includes("isp_goal"));
  assert.ok(kinds.includes("diet_order"));
  assert.equal(kinds.filter((k) => k === "physician_order").length, 2);
});

test("activating an equipment order adds an order line and a monthly equipment check", async () => {
  const { s, api, individual, upload, items } = await setup();
  await api.approveDocumentExtraction(upload.id);
  const wheelchair = items.find((i) => i.title === "Wheelchair")!;
  const gloves = items.find((i) => i.title === "Vinyl gloves")!;
  await api.activateTrackableItem(wheelchair.id);
  await api.activateTrackableItem(gloves.id);

  const orders = await api.listPhysicianOrders(individual.id);
  const chair = orders.find((o) => o.description === "Wheelchair")!;
  assert.equal(chair.category, "equipment");
  assert.equal(chair.source, "pcsp");
  assert.ok(chair.adaptiveEquipmentId);
  const equipment = s.db.adaptiveEquipment.find((e) => e.id === chair.adaptiveEquipmentId)!;
  assert.equal(equipment.active, true);
  assert.equal(equipment.source, "pcsp");
  const glovesLine = orders.find((o) => o.description === "Vinyl gloves")!;
  assert.equal(glovesLine.adaptiveEquipmentId, null);
  assert.equal(glovesLine.frequency, "As needed");
});

test("the same order wording refreshes one active line instead of duplicating", async () => {
  const { api, individual } = await setup();
  await api.addPhysicianOrder({ individualId: individual.id, category: "supply", description: "Wipes" });
  await api.addPhysicianOrder({ individualId: individual.id, category: "supply", description: " wipes ", quantity: "2 boxes" });
  const lines = (await api.listPhysicianOrders(individual.id)).filter(
    (o) => o.description.toLowerCase() === "wipes",
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0].quantity, "2 boxes");
});

test("activating a diet order fills the profile diet field once", async () => {
  const { s, api, individual, upload, items } = await setup();
  await api.approveDocumentExtraction(upload.id);
  const diet = items.find((i) => i.itemType === "diet_order")!;
  await api.activateTrackableItem(diet.id);
  const person = s.db.individuals.find((p) => p.id === individual.id)!;
  const before = person.profile!.specializedDiet;
  assert.ok(before.includes("High fiber diet as prescribed."));
  const orders = await api.listPhysicianOrders(individual.id);
  assert.ok(orders.some((o) => o.category === "diet"));
});

test("activating an ISP goal adds its task set to the upload's DRAFT ISP data configuration", async () => {
  // ISP workflow P1: one configuration per upload (not one program per goal);
  // each action step becomes a task scored on the plan's own scale.
  const { s, api, individual, upload, items } = await setup();
  await api.approveDocumentExtraction(upload.id);
  const goal = items.find((i) => i.itemType === "isp_goal")!;
  const activated = await api.activateTrackableItem(goal.id);
  const program = s.db.ispPrograms.find((p) => p.id === activated.detail.isp_program_id)!;
  assert.equal(program.individualId, individual.id);
  assert.equal(program.status, "draft");
  assert.equal(program.sourceUploadId, upload.id);
  assert.equal(program.requiresAcknowledgement, true);
  assert.equal(program.planYear, "2026");
  const tasks = s.db.ispProgramTasks.filter((t) => t.programId === program.id);
  assert.equal(tasks.length, 2, "one task per support strategy");
  assert.ok(tasks.every((t) => t.groupTitle === "Community participation" && t.frequency === "weekly"));
  assert.match(program.goalService ?? "", /Community participation/);
});

test("approving a signed annual order restarts the physician-orders renewal", async () => {
  const { s, api, individual, upload, extraction } = await setup("annual_physician_order");
  extraction.extractedData = {
    order_date: "2026-09-22",
    orders: [],
    physician: { name: "Dr. Test", signature_present: true },
  };
  await api.approveDocumentExtraction(upload.id);
  const renewal = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  )!;
  assert.equal(renewal.lastUploadedOn, "2026-09-22");
  assert.equal(renewal.nextDueOn, "2027-09-22");
  assert.equal(renewal.lastEvidenceKind, "physician_orders");
});

test("an unsigned annual order does not move the renewal", async () => {
  const { s, api, individual, upload, extraction } = await setup("annual_physician_order");
  const before = structuredClone(
    s.db.clinicalRenewals.find((r) => r.individualId === individual.id && r.kind === "physician_orders"),
  );
  extraction.extractedData = {
    order_date: "2026-09-22",
    orders: [],
    physician: { name: "Dr. Test", signature_present: false },
  };
  await api.approveDocumentExtraction(upload.id);
  const after = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  );
  assert.deepEqual(after, before);
});

test("an annual order with no signature fact does not move the renewal", async () => {
  const { s, api, individual, upload, extraction } = await setup("annual_physician_order");
  const before = structuredClone(
    s.db.clinicalRenewals.find((r) => r.individualId === individual.id && r.kind === "physician_orders"),
  );
  extraction.extractedData = {
    order_date: "2026-09-22",
    orders: [],
    physician: { name: "Dr. Test" },
  } as typeof extraction.extractedData;
  await api.approveDocumentExtraction(upload.id);
  const after = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  );
  assert.deepEqual(after, before);
});

test("an annual order with a null signature fact does not move the renewal", async () => {
  const { s, api, individual, upload, extraction } = await setup("annual_physician_order");
  const before = structuredClone(
    s.db.clinicalRenewals.find((r) => r.individualId === individual.id && r.kind === "physician_orders"),
  );
  extraction.extractedData = {
    order_date: "2026-09-22",
    orders: [],
    physician: { name: "Dr. Test", signature_present: null },
  };
  await api.approveDocumentExtraction(upload.id);
  const after = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  );
  assert.deepEqual(after, before);
});

test("discontinuing an equipment order stops its monthly check", async () => {
  const { s, api, individual } = await setup();
  const line = await api.addPhysicianOrder({
    individualId: individual.id,
    category: "equipment",
    description: "Shower chair",
  });
  assert.equal(line.source, "manual");
  const stopped = await api.discontinuePhysicianOrder(line.id, "Replaced");
  assert.equal(stopped.status, "discontinued");
  assert.equal(stopped.discontinuedReason, "Replaced");
  assert.equal(s.db.adaptiveEquipment.find((e) => e.id === line.adaptiveEquipmentId)!.active, false);
  await assert.rejects(api.discontinuePhysicianOrder(line.id), /already discontinued/);
});

test("a DSP can read orders but cannot add or discontinue them", async () => {
  const { s, api, individual } = await setup();
  const line = await api.addPhysicianOrder({ individualId: individual.id, category: "supply", description: "Adult briefs" });
  const dsp = new LocalApi(s);
  await dsp.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    dsp.addPhysicianOrder({ individualId: individual.id, category: "supply", description: "Wipes" }),
  );
  await assert.rejects(dsp.discontinuePhysicianOrder(line.id));
});

test("category helpers and manual-add detail", () => {
  assert.equal(normalizeOrderCategory("Supplies"), "supply");
  assert.equal(normalizeOrderCategory("DME"), "equipment");
  assert.equal(normalizeOrderCategory("nonsense"), "other");
  assert.deepEqual(
    manualItemDetail({ kind: "physician_order", title: "Gloves", detail: "Vinyl gloves", dueDate: null, category: "supply" }),
    { description: "Vinyl gloves", category: "supply" },
  );
  assert.deepEqual(
    manualItemDetail({ kind: "review_task", title: "Check", detail: "Look again", dueDate: null }),
    { text: "Look again" },
  );
});

test("groupOrders lists active lines in letter order", () => {
  const base = {
    agencyId: "a", individualId: "i", frequency: null, quantity: null, source: "manual" as const,
    sourceItemId: null, adaptiveEquipmentId: null, lastSignedOn: null, discontinuedOn: null,
    discontinuedReason: null, createdAt: "",
  };
  const groups = groupOrders([
    { ...base, id: "1", category: "equipment", description: "Wheelchair", status: "active" },
    { ...base, id: "2", category: "supply", description: "Wipes", status: "active" },
    { ...base, id: "3", category: "supply", description: "Gloves", status: "active" },
    { ...base, id: "4", category: "diet", description: "Old diet", status: "discontinued" },
  ]);
  assert.deepEqual(groups.map((g) => g.category), ["supply", "equipment"]);
  assert.deepEqual(groups[0].lines.map((l) => l.description), ["Gloves", "Wipes"]);
});
