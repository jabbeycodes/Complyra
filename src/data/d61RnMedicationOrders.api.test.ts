import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { canManageMedicationOrders, holdsRnRole } from "./permissions";
import { assertPrescriptionUpload, missingScriptMessage } from "./medicationOrders";
import { DEMO_PASSWORD } from "./types";
import type { CreateMedicationOrderInput, SessionUser } from "./types";

/**
 * D61 (founder rule): only an RN adds / changes a medication order, an order
 * cannot activate without its prescription (script), and caseload staff open
 * the script from the medication. The LocalApi mirrors every hosted gate, so
 * these cases run the full lifecycle; the hosted case proves the refusal
 * happens before any MAR write. The database half is
 * supabase/tests/d61_rn_medication_orders.sql.
 */

const login = (username: string) => ({
  agencyCode: DEMO_AGENCY_CODE,
  username,
  password: DEMO_PASSWORD,
});
const pdf = (name = "script.pdf") => new File(["%PDF-1.4"], name, { type: "application/pdf" });

function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  return { store, api: new LocalApi(store) };
}

/** An Individual at the demo nurse's home (Cedar). */
async function nurseAndPerson(api: LocalApi) {
  const session = await api.signIn(login(DEMO_NURSE_USERNAME));
  const workspace = await api.loadWorkspace(session);
  const person = workspace.individuals.find((p) => p.name === "Ellis Hart")!;
  assert.ok(person, "seed includes Ellis Hart at the nurse's home");
  return { session, person };
}

const order = (individualId: string, extra: Partial<CreateMedicationOrderInput> = {}) => ({
  individualId,
  medicationName: "Levetiracetam",
  dose: "500 mg",
  route: "By mouth",
  schedule: "Twice daily",
  scheduleTimes: ["08:00", "20:00"],
  prescriberName: "Dr. Rivera",
  reason: "Seizures",
  ...extra,
});

test("D61: the RN rule is a role rule, not a permission", () => {
  assert.equal(holdsRnRole("nurse"), true);
  for (const role of ["administrator", "program_manager", "house_manager", "dsp", "auditor"]) {
    assert.equal(holdsRnRole(role), false, role);
    assert.equal(canManageMedicationOrders(role), false, role);
  }
  assert.equal(canManageMedicationOrders("nurse"), true);
});

test("D61: administrator, PM-like and HM seats cannot add an order; the RN can", async () => {
  const { api } = setup();
  const { person } = await nurseAndPerson(api);
  for (const username of [DEMO_ADMIN_USERNAME, DEMO_HM_USERNAME, DEMO_DSP_USERNAME]) {
    await api.signIn(login(username));
    await assert.rejects(
      () => api.createMedicationOrder(order(person.id, { prescriptionFile: pdf() })),
      /Only an RN can add a medication order/,
      username,
    );
  }
  await api.signIn(login(DEMO_NURSE_USERNAME));
  const draft = await api.createMedicationOrder(order(person.id));
  assert.equal(draft.status, "draft");
  assert.equal(draft.prescriptionFileId, null, "a draft may be saved before the script arrives");
});

test("D61: no script, no activation — the refusal names what is missing; nothing reaches the MAR", async () => {
  const { api, store } = setup();
  const { person } = await nurseAndPerson(api);
  const draft = await api.createMedicationOrder(order(person.id));
  const medsBefore = store.db.medications.length;
  await assert.rejects(
    () => api.activateMedicationOrder(draft.id, { initialCount: 30 }),
    (err: Error) => err.message === missingScriptMessage("Levetiracetam"),
  );
  assert.equal(store.db.medications.length, medsBefore, "no MAR medication was created");
  assert.equal(
    missingScriptMessage("Levetiracetam"),
    "This order cannot be activated yet: the prescription (script) for Levetiracetam has not been uploaded. Upload the script, then activate.",
  );
});

test("D61: attach the script, activate, and the MAR medication carries the script; a replacement follows it", async () => {
  const { api, store } = setup();
  const { person } = await nurseAndPerson(api);
  const draft = await api.createMedicationOrder(order(person.id));
  const withScript = await api.attachMedicationOrderScript(draft.id, pdf("levetiracetam.pdf"));
  assert.ok(withScript.prescriptionFileId);
  const file = store.db.chartFiles.find((f) => f.id === withScript.prescriptionFileId)!;
  assert.equal(file.kind, "prescription");
  assert.equal(file.individualId, person.id);

  const active = await api.activateMedicationOrder(draft.id, { initialCount: 30 });
  const med = store.db.medications.find((m) => m.id === active.medicationId)!;
  assert.equal(med.prescriptionFileId, withScript.prescriptionFileId);

  const replaced = await api.attachMedicationOrderScript(draft.id, pdf("levetiracetam-new.pdf"));
  assert.notEqual(replaced.prescriptionFileId, withScript.prescriptionFileId);
  assert.equal(
    store.db.medications.find((m) => m.id === active.medicationId)!.prescriptionFileId,
    replaced.prescriptionFileId,
  );
  assert.ok(
    store.db.chartFiles.some((f) => f.id === withScript.prescriptionFileId),
    "the earlier script stays on file as history",
  );
  const actions = store.db.audit.filter((e) => e.targetId === draft.id).map((e) => e.action);
  assert.ok(actions.includes("medication.prescription_uploaded"));
  assert.ok(actions.includes("medication.prescription_replaced"));
});

test("D61: a script given at entry is filed with the draft; a non-PDF/photo file is refused", async () => {
  const { api } = setup();
  const { person } = await nurseAndPerson(api);
  const draft = await api.createMedicationOrder(order(person.id, { prescriptionFile: pdf() }));
  assert.ok(draft.prescriptionFileId);
  await assert.rejects(
    () =>
      api.createMedicationOrder(
        order(person.id, { prescriptionFile: new File(["x"], "notes.docx", { type: "application/msword" }) }),
      ),
    /PDF, PNG, or JPG/,
  );
  assert.doesNotThrow(() => assertPrescriptionUpload(new File(["x"], "scan.jpg", { type: "image/jpeg" })));
});

test("D61: non-RN seats cannot attach a script, edit, discard or discontinue", async () => {
  const { api } = setup();
  const { person } = await nurseAndPerson(api);
  const draft = await api.createMedicationOrder(order(person.id, { prescriptionFile: pdf() }));
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await assert.rejects(() => api.attachMedicationOrderScript(draft.id, pdf()), /Only an RN/);
  await assert.rejects(() => api.updateMedicationOrder(draft.id, { dose: "1 g" }), /Only an RN/);
  await assert.rejects(() => api.discardMedicationOrder(draft.id), /Only an RN/);
  await assert.rejects(() => api.activateMedicationOrder(draft.id, { initialCount: 3 }), /Only an RN/);
});

test("D61: caseload staff open the script from the medication; staff off the caseload do not", async () => {
  const { api, store } = setup();
  const { person } = await nurseAndPerson(api);
  const draft = await api.createMedicationOrder(order(person.id, { prescriptionFile: pdf("ellis-script.pdf") }));
  const active = await api.activateMedicationOrder(draft.id, { initialCount: 30 });
  const fileId = active.prescriptionFileId!;

  // The demo DSP works the same home: the script opens.
  const dsp = store.db.profiles.find((p) => p.username === DEMO_DSP_USERNAME)!;
  const dspSeat = store.db.memberships.find((m) => m.userId === dsp.id)!;
  const ellisSite = store.db.individuals.find((p) => p.id === person.id)!.siteId;
  dspSeat.siteId = ellisSite;
  await api.signIn(login(DEMO_DSP_USERNAME));
  const opened = await api.getChartFile({ type: "prescription", id: fileId });
  assert.equal(opened?.name, "ellis-script.pdf");

  // Moved to another home with no assignment to this Individual: refused.
  const otherSite = store.db.sites.find((s) => s.id !== ellisSite)!;
  dspSeat.siteId = otherSite.id;
  store.db.assignments = store.db.assignments.filter(
    (a) => !(a.userId === dsp.id && (a.siteId === ellisSite || a.individualId === person.id)),
  );
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.getChartFile({ type: "prescription", id: fileId }));
});

test("T446: the activation queue lists every pending draft the viewer can read, with its script state", async () => {
  const { api } = setup();
  const { person } = await nurseAndPerson(api);
  const noScript = await api.createMedicationOrder(order(person.id, { medicationName: "Vitamin C" }));
  const withScript = await api.createMedicationOrder(
    order(person.id, { medicationName: "Metformin", prescriptionFile: pdf() }),
  );
  const queue = (await api.listMedicationOrderWorklist()).filter((o) => o.status === "draft");
  const ids = queue.map((o) => o.id);
  assert.ok(ids.includes(noScript.id), "a draft with no script is on the queue");
  assert.ok(ids.includes(withScript.id), "a draft with a script is on the queue");
  assert.equal(queue.find((o) => o.id === noScript.id)!.prescriptionFileId, null);

  // A non-RN viewer (administrator) sees the same pending drafts read-only.
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const adminIds = (await api.listMedicationOrderWorklist()).map((o) => o.id);
  assert.ok(adminIds.includes(noScript.id) && adminIds.includes(withScript.id));
});

test("D61 hosted: activation without a script is refused before any MAR write", async () => {
  const writes: string[] = [];
  const draftRow = {
    id: "order-1",
    agency_id: "agency-1",
    individual_id: "person-1",
    medication_name: "Levetiracetam",
    dose: "500 mg",
    route: "By mouth",
    schedule: "BID",
    schedule_times: ["08:00", "20:00"],
    is_prn: false,
    start_date: "2026-12-18",
    prescriber_name: "Dr. Rivera",
    reason: "Seizures",
    status: "draft",
    prescription_file_id: null,
  };
  const query = (table: string) => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const name of ["select", "eq", "in", "order", "limit"]) chain[name] = self;
    for (const name of ["insert", "update", "upsert", "delete"]) {
      chain[name] = () => {
        writes.push(`${name} ${table}`);
        return chain;
      };
    }
    chain.maybeSingle = async () => ({ data: table === "medication_orders" ? draftRow : null, error: null });
    chain.single = chain.maybeSingle;
    return chain;
  };
  const client = { from: query, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "rn-1", agencyId: "agency-1", roleKey: "nurse", fullName: "Test RN", permissions: {} }) as unknown as SessionUser;
  await assert.rejects(
    () => api.activateMedicationOrder("order-1", { initialCount: 30 }),
    (err: Error) => err.message === missingScriptMessage("Levetiracetam"),
  );
  assert.deepEqual(writes, [], "no medication, schedule or count was written");

  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "pm-1", agencyId: "agency-1", roleKey: "program_manager", fullName: "Test PM", permissions: {} }) as unknown as SessionUser;
  await assert.rejects(
    () => api.activateMedicationOrder("order-1", { initialCount: 30 }),
    /Only an RN can activate/,
  );
  await assert.rejects(
    () => api.createMedicationOrder(order("person-1", { prescriptionFile: pdf() })),
    /Only an RN can add/,
  );
  assert.deepEqual(writes, []);
});
