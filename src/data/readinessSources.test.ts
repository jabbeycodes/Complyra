/** Reading readiness evidence: server payloads, demo data, scope and denial. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import { mapReadinessSources } from "./readinessEvidence";

const password = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function signedIn(roleKey?: string) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const member = roleKey ? store.db.memberships.find((m) => m.roleKey === roleKey) : null;
  const username = member ? store.db.profiles.find((p) => p.id === member.userId)!.username : DEMO_ADMIN_USERNAME;
  const api = new LocalApi(store);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password });
  return { store, api, member };
}

test("a server payload maps to sources", () => {
  const s = mapReadinessSources({
    staff: [{ user_id: "u1", name: "Ava", role_key: "dsp" }],
    requirements: [{ id: "r1", label: "CPR", kind: "certificate", key: "cpr", record_keys: ["CPR"], dmh_requirement_id: "first-aid-cpr-biennial", due_every_days: null, required_role_keys: [] }],
    certificates: { state: "ok", records: [{ user_id: "u1", record_key: "CPR", recorded_on: "2026-01-01", expires_on: "2028-01-01" }] },
    trainings: { state: "not_permitted", records: [] },
    event_reports: { state: "ok", count: 4 },
  });
  assert.equal(s.certificates.records[0].recordKey, "CPR");
  assert.equal(s.trainings.state, "not_permitted");
  assert.equal(s.eventReports.count, 4);
  assert.equal(s.requirements[0].dueEveryDays, null);
});

test("a payload that is missing or malformed is failed, never ok", () => {
  for (const raw of [null, undefined, {}, [], { certificates: { state: "yes" } }]) {
    const s = mapReadinessSources(raw);
    assert.equal(s.certificates.state, "failed");
    assert.equal(s.trainings.state, "failed");
    assert.equal(s.eventReports.state, "failed");
  }
});

test("demo: the administrator reads real certificates for the agency's staff", async () => {
  const { api, store } = await signedIn();
  const s = await api.getReadinessSources();
  assert.equal(s.certificates.state, "ok");
  assert.ok(s.staff.length > 1);
  assert.ok(s.staff.every((p) => p.roleKey !== "auditor"));
  const cert = store.db.certificates[0];
  assert.ok(s.certificates.records.some((r) => r.userId === cert.userId && r.recordKey === cert.certName && r.expiresOn === cert.expiresOn));
  assert.ok(s.requirements.some((r) => r.dmhRequirementId === "first-aid-cpr-biennial"));
});

test("demo: a role without audit.read is refused", async () => {
  const { api } = await signedIn("dsp");
  await assert.rejects(api.getReadinessSources());
});

test("demo: a house manager gets only their homes' staff", async () => {
  const { api, store, member } = await signedIn("house_manager");
  const all = (await (await signedIn()).api.getReadinessSources()).staff;
  const role = store.db.agencyRoles.find((r) => r.key === "house_manager" && r.agencyId === member!.agencyId)!;
  role.permissions["audit.read"] = true;
  role.permissions["hr.view_staff"] = true;
  const s = await api.getReadinessSources();
  assert.ok(s.staff.length > 0 && s.staff.length < all.length);
  const ids = new Set(s.staff.map((p) => p.userId));
  assert.ok(s.certificates.records.every((r) => ids.has(r.userId)));
});
