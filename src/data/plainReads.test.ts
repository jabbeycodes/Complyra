import { test } from "node:test";
import assert from "node:assert/strict";
import type { ComplyraApi } from "./localApi";
import type { HrStore } from "./hrStore";
import { plainHubReads, plainReads } from "./plainReads";

const typed = "Sample <b>Bold</b> Person";

class StoredNames {
  #rows = [{ staffName: typed, note: "Kept <b>as written</b>" }];
  async getSiteShiftNotes() {
    return this.#rows;
  }
  async listWeeklyChecklists() {
    return this.#rows;
  }
  async listNotifications() {
    return [{ title: "Shift", body: `Needed from ${typed}.` }];
  }
  /** Stands for a write that reads first: it must see the stored name. */
  async sealedName() {
    return (await this.getSiteShiftNotes())[0].staffName;
  }
}

test("T728: screens get plain names; sealed rows and the api's own reads keep the stored ones", async () => {
  const stored = new StoredNames();
  const api = plainReads(stored as unknown as ComplyraApi) as unknown as StoredNames;
  const [note] = await api.getSiteShiftNotes();
  assert.equal(note.staffName, "Sample Bold Person");
  assert.equal(note.note, "Kept <b>as written</b>");
  assert.equal((await api.listNotifications())[0].body, "Needed from Sample Bold Person.");
  assert.equal((await api.listWeeklyChecklists())[0].staffName, typed);
  assert.equal(await api.sealedName(), typed);
  assert.equal(api.getSiteShiftNotes, api.getSiteShiftNotes, "a stable function, so effects do not rerun");
  (api as { getSiteShiftNotes: unknown }).getSiteShiftNotes = async () => [];
  assert.deepEqual(await api.getSiteShiftNotes(), [], "a method replaced later is the one called");
});

test("T728: Employee Hub records show plain names, and a signature stays as signed", async () => {
  const store = plainHubReads({
    listBinderDocuments: async () => [{ uploadedByName: typed, verifiedByName: typed }],
    listDocumentAcks: async () => [{ signatureName: typed }],
  } as unknown as HrStore) as unknown as Record<string, () => Promise<Record<string, string>[]>>;
  assert.deepEqual(await store.listBinderDocuments(), [
    { uploadedByName: "Sample Bold Person", verifiedByName: "Sample Bold Person" },
  ]);
  assert.equal((await store.listDocumentAcks())[0].signatureName, typed);
});

test("T777: the admission owner card and the event report handoff show plain names", async () => {
  const card = { owner: { name: typed, assignedByName: typed }, candidates: [{ userId: "u1", name: typed }] };
  const plainCard = {
    owner: { name: "Sample Bold Person", assignedByName: "Sample Bold Person" },
    candidates: [{ userId: "u1", name: "Sample Bold Person" }],
  };
  const api = plainReads({
    getAdmissionOwner: async () => card,
    setAdmissionOwner: async () => card,
    getGerHandoff: async () => ({ admissionOwner: { name: typed }, notices: [{ name: typed }], assignments: [{ name: typed }] }),
  } as unknown as ComplyraApi);
  assert.deepEqual(await api.getAdmissionOwner("i1"), plainCard);
  assert.deepEqual(await api.setAdmissionOwner("i1", "u1"), plainCard);
  assert.deepEqual(await api.getGerHandoff("g1"), {
    admissionOwner: { name: "Sample Bold Person" },
    notices: [{ name: "Sample Bold Person" }],
    assignments: [{ name: "Sample Bold Person" }],
  });
});
