/**
 * H-19 (HR P0, verified live 2026-12-04): the employee self-view told a
 * staff member a certification was missing while HR saw the same record
 * as valid — the self-view could not read the record HR entered
 * (staff_certificates RLS / LocalApi's read gate refused a staff member's
 * own rows). Pins, on the real LocalApi over one shared store:
 *  - a staff member reads the certificate HR entered for them, with the
 *    same values HR sees;
 *  - a staff member still cannot read a colleague's certificates;
 *  - the readiness engine, fed by that API, shows the HR-entered record
 *    as valid in the staff member's own verdict.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import {
  loadStaffReadiness,
  readinessSharedReads,
  type ReadinessStore,
} from "./staffReadiness";

const HR_USERNAME = "tanya.brooks";

async function apiAs(shared: MemoryStore, username: string) {
  const api = new LocalApi(shared);
  const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
  const workspace = await api.loadWorkspace(session);
  return { api, session, workspace };
}

test("a staff member reads the certificate HR entered for them, exactly as HR sees it", async () => {
  const shared = new MemoryStore(structuredClone(createEvergreenSeed()));
  const hr = await apiAs(shared, HR_USERNAME);
  const dspId = hr.workspace.staff.find((p) => p.username === DEMO_DSP_USERNAME)?.id;
  assert.ok(dspId, "demo DSP exists");
  const entered = await hr.api.addCertificate({
    userId: dspId,
    certName: "CPR & First Aid",
    issuedOn: "2026-01-01",
    expiresOn: "2027-12-01",
  });

  const self = await apiAs(shared, DEMO_DSP_USERNAME);
  const mine = await self.api.listCertificates(self.session.userId);
  const hrView = await hr.api.listCertificates(dspId);
  const pick = (rows: typeof mine) =>
    rows.filter((c) => c.id === entered.id).map((c) => [c.certName, c.issuedOn, c.expiresOn]);
  assert.deepEqual(pick(mine), [["CPR & First Aid", "2026-01-01", "2027-12-01"]]);
  assert.deepEqual(pick(mine), pick(hrView), "the self-view and HR read the same record");

  const colleague = self.workspace.staff.find((p) => p.id !== self.session.userId);
  assert.ok(colleague, "another staff member exists");
  await assert.rejects(() => self.api.listCertificates(colleague.id), /do not have permission/);
});

test("the staff member's own verdict shows the HR-entered certificate as valid", async () => {
  const shared = new MemoryStore(structuredClone(createEvergreenSeed()));
  const hr = await apiAs(shared, HR_USERNAME);
  const dspId = hr.workspace.staff.find((p) => p.username === DEMO_DSP_USERNAME)?.id;
  assert.ok(dspId);
  await hr.api.addCertificate({
    userId: dspId,
    certName: "CPR & First Aid",
    issuedOn: "2026-01-01",
    expiresOn: "2027-12-01",
  });
  const self = await apiAs(shared, DEMO_DSP_USERNAME);

  // A store whose own projection carries NO certificates — the pre-fix
  // self-view condition — and a binder with nothing else outstanding.
  const store: ReadinessStore = {
    listReadinessRequirements: async () => [
      {
        id: "req-cpr",
        agencyId: self.session.agencyId,
        key: "CPR",
        label: "CPR certification",
        kind: "certificate",
        dueEveryDays: null,
        requiredRoleKeys: [],
        active: true,
      },
    ],
    getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
    listBinderDocuments: async () => [],
    getEmergencyContact: async () => null,
    listDocuments: async () => [],
    listDocumentAcks: async () => [],
    peekBinder: async (staffId) => ({
      id: "",
      agencyId: self.session.agencyId,
      staffId,
      sections: [
        {
          key: "certs",
          title: "Certifications",
          items: [
            { key: "cpr-first-aid", label: "CPR & First Aid", kind: "certificate", matchKeys: ["CPR", "First Aid"] },
          ],
        },
      ],
      createdAt: "",
      updatedAt: "",
    }),
  };
  const readiness = await loadStaffReadiness(
    store,
    self.api,
    { userId: self.session.userId, roleKey: self.session.roleKey },
    readinessSharedReads(store),
    { nowIso: "2026-12-05T15:00:00.000Z", today: "2026-12-05" },
  );
  assert.equal(readiness.requirements[0].status, "complete");
  assert.equal(readiness.verdict, "ready");
  assert.deepEqual(readiness.reasons, []);
});
