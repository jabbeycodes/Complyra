/**
 * PHASE 8 family access — the demo store mirrors the database contract
 * (migration 20261206220000; pgTAP family_viewer_access.sql is the
 * authoritative boundary test). Test people are referred to generically.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD, LOGIN_FAILED_MESSAGE, LOGIN_NO_MEMBERSHIP_MESSAGE } from "./types";
import {
  canManageFamilyAccess,
  clockLabel,
  familyAccessStatus,
  FAMILY_TOKEN_LENGTH,
  RELATIONSHIP_KINDS,
  familyActivationRoute,
  familyActivationToken,
  familyActivationUrl,
  mapViewerHome,
  medicineTimesLabel,
  validateFamilyAccessGrant,
  type FamilyAccessGrant,
} from "./familyAccess";
import { centralTodayIso } from "./menuRecords";

const login = (username: string, password = DEMO_PASSWORD) => ({ agencyCode: DEMO_AGENCY_CODE, username, password });

function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  return { store, api: new LocalApi(store) };
}

function addDays(days: number) {
  const date = new Date(`${centralTodayIso()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("only administrators and house managers manage family access", () => {
  for (const roleKey of ["administrator", "house_manager"]) assert.equal(canManageFamilyAccess({ roleKey }), true, roleKey);
  for (const roleKey of ["program_manager", "dsp", "nurse", "hr", "auditor"]) {
    assert.equal(canManageFamilyAccess({ roleKey }), false, roleKey);
  }
  assert.equal(canManageFamilyAccess(null), false);
});

test("grant input is validated before it reaches the server", () => {
  const ok = { individualId: "x", personName: "A Person", relationshipKind: "parent" as const, username: "a.person" };
  assert.equal(validateFamilyAccessGrant(ok), null);
  assert.match(validateFamilyAccessGrant({ ...ok, personName: " " }) ?? "", /name/);
  assert.match(validateFamilyAccessGrant({ ...ok, username: "a b" }) ?? "", /username/);
  assert.match(validateFamilyAccessGrant({ ...ok, relationshipKind: "staff" as never }) ?? "", /related/);
});

test("grant status reads waiting, expired, active, ended", () => {
  const base: FamilyAccessGrant = {
    id: "g", individualId: "i", personName: "P", relationshipKind: "parent", username: "p.p",
    grantedAt: "2026-12-01T00:00:00Z", grantedByName: "", activatedAt: null, revokedAt: null,
    revokedByName: "", revokeReason: "", linkExpiresAt: "2026-12-08T00:00:00Z",
  };
  assert.equal(familyAccessStatus(base, Date.parse("2026-12-02T00:00:00Z")), "waiting");
  assert.equal(familyAccessStatus(base, Date.parse("2026-12-09T00:00:00Z")), "link_expired");
  assert.equal(familyAccessStatus({ ...base, activatedAt: "2026-12-02T00:00:00Z" }), "active");
  assert.equal(familyAccessStatus({ ...base, activatedAt: "x", revokedAt: "2026-12-03T00:00:00Z" }), "ended");
});

test("the family view mapper copies only the named fields", () => {
  const home = mapViewerHome({
    viewer: { name: "V", relationshipKind: "legal_guardian" },
    agencyName: "Agency",
    profile: { fullName: "Person", diagnosis: "should not pass", allergies: [{ allergen: "Nuts", reaction: "Hives", status: "x" }] },
    programs: [], appointments: [], medications: [],
    gers: [{ id: 1 }], funds: [{ amount: 1 }],
  });
  assert.ok(home);
  assert.deepEqual(Object.keys(home).sort(), ["agencyName", "appointments", "medications", "profile", "programs", "viewer"]);
  assert.equal(JSON.stringify(home).includes("should not pass"), false);
  assert.deepEqual(home.profile.allergies, [{ allergen: "Nuts", reaction: "Hives" }]);
  assert.equal(mapViewerHome(null), null);
  assert.equal(mapViewerHome({ profile: {} }), null, "no person, no view");
});

test("activation links parse only the exact one-time route", () => {
  const token = "ab".repeat(32);
  assert.equal(familyActivationToken(`#/family-activate/${token}`), token);
  assert.equal(familyActivationToken(`#/family-activate/${token}x`), undefined);
  assert.equal(familyActivationToken(`#/employee-activate/${token}`), undefined);
  assert.equal(familyActivationUrl(token, "https://secure.example", "/"), `https://secure.example/#/family-activate/${token}`);
  assert.equal(clockLabel("09:30"), "9:30 AM");
  assert.equal(clockLabel("13:05"), "1:05 PM");
});

test("family access end to end in the demo store: grant, activate, read-only view, revoke", async () => {
  const { store, api } = setup();

  // Staff who are not administrator / house manager cannot grant.
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const somePerson = store.db.individuals.find((row) => row.agencyId === dsp.agencyId)!;
  await assert.rejects(() => api.grantFamilyAccess({
    individualId: somePerson.id, personName: "A Guardian", relationshipKind: "legal_guardian", username: "a.guardian",
  }), /administrator or house manager/);
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(() => api.grantFamilyAccess({
    individualId: somePerson.id, personName: "A Guardian", relationshipKind: "legal_guardian", username: "a.guardian",
  }), /administrator or house manager/);

  // The administrator grants.
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const person = store.db.individuals.find((row) => row.agencyId === admin.agencyId)!;
  const other = store.db.individuals.find((row) => row.agencyId === admin.agencyId && row.id !== person.id)!;
  // Fixtures on both people so the view's scoping is meaningful.
  const appointment = (id: string, individualId: string, consultant: string) => ({
    id, agencyId: admin.agencyId, individualId, startsOn: addDays(5), startTime: "09:30", endTime: "10:00",
    timezone: "America/Chicago", consultant, specialty: "", reason: "", visitAddress: "",
    createdBy: admin.userId, createdByName: "", createdAt: new Date().toISOString(),
    updatedBy: admin.userId, updatedByName: "", updatedAt: new Date().toISOString(),
    deletedBy: "", deletedByName: "", deletedAt: null, completedBy: "", completedByName: "",
    completedAt: null, visitComments: "", consultationFileId: null,
  });
  store.db.appointments.push(
    appointment("fa-appt-own", person.id, "Own Provider"),
    appointment("fa-appt-other", other.id, "Other Person Provider"),
  );
  const link = await api.grantFamilyAccess({
    individualId: person.id, personName: "A Guardian", relationshipKind: "legal_guardian", username: "A.Guardian",
  });
  assert.match(link.token, /^[0-9a-f]{64}$/);
  assert.equal(link.username, "a.guardian");
  assert.equal(link.agencyCode, DEMO_AGENCY_CODE);
  await assert.rejects(() => api.grantFamilyAccess({
    individualId: other.id, personName: "Someone", relationshipKind: "parent", username: "a.guardian",
  }), /already used/);
  const listed = await api.listFamilyAccess(person.id);
  assert.equal(listed.length, 1);
  assert.equal(familyAccessStatus(listed[0]), "waiting");
  assert.ok(store.db.audit.some((row) => row.action === "viewer.access_granted" && row.targetId === person.id
    && row.actorId === admin.userId && row.detail.includes("A Guardian") && row.detail.includes(person.fullName)));

  // Activation: once only; short passwords refused.
  await assert.rejects(() => api.activateDemoViewer(link.token, "short"), /12 characters/);
  const activated = await api.activateDemoViewer(link.token, "a-long-family-password");
  assert.deepEqual(activated, { agencyCode: DEMO_AGENCY_CODE, username: "a.guardian" });
  await assert.rejects(() => api.activateDemoViewer(link.token, "a-long-family-password"), /expired, was already used/);

  // The viewer signs in: never a staff session, only the family view.
  await assert.rejects(() => api.signIn(login("a.guardian", "a-long-family-password")),
    new RegExp(LOGIN_NO_MEMBERSHIP_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(await api.getSession(), null);
  const home = await api.getViewerHome();
  assert.ok(home);
  assert.equal(home.profile.fullName, person.fullName);
  assert.deepEqual(Object.keys(home).sort(), ["agencyName", "appointments", "medications", "profile", "programs", "viewer"]);
  assert.ok(home.appointments.some((row) => row.provider === "Own Provider"));
  assert.equal(home.appointments.some((row) => row.provider === "Other Person Provider"), false,
    "another Individual's appointments never appear");
  assert.equal(JSON.stringify(home).includes(other.fullName), false, "another Individual's name never appears");

  // Staff calls fail for the viewer.
  await assert.rejects(() => api.listFamilyAccess(person.id));
  await assert.rejects(() => api.grantFamilyAccess({
    individualId: person.id, personName: "X", relationshipKind: "parent", username: "x.x",
  }));

  // Relationship change and revoke by the administrator are audit-stamped.
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  assert.equal(await api.getViewerHome(), null, "a staff sign-in clears the viewer session");
  const grantId = (await api.listFamilyAccess(person.id))[0].id;
  await api.updateFamilyAccess(grantId, { relationshipKind: "parent" });
  assert.ok(store.db.audit.some((row) => row.action === "viewer.relationship_changed" && row.detail.includes("legal guardian") && row.detail.includes("parent")));
  await api.revokeFamilyAccess(grantId, "Guardianship ended");
  assert.ok(store.db.audit.some((row) => row.action === "viewer.access_revoked" && row.detail.includes("Guardianship ended")));
  assert.equal(familyAccessStatus((await api.listFamilyAccess(person.id))[0]), "ended");
  await assert.rejects(() => api.revokeFamilyAccess(grantId, ""), /already ended/);

  // After revoke the account cannot sign in and sees nothing.
  await assert.rejects(() => api.signIn(login("a.guardian", "a-long-family-password")),
    new RegExp(LOGIN_FAILED_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(await api.getViewerHome(), null);
});

test("a house manager grants for a person at their home", async () => {
  const { store, api } = setup();
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const siteIds = new Set(store.db.assignments.filter((row) => row.userId === hm.userId && row.siteId).map((row) => row.siteId));
  if (hm.siteId) siteIds.add(hm.siteId);
  const person = store.db.individuals.find((row) => siteIds.has(row.siteId));
  assert.ok(person, "the demo house manager has a person at their home");
  const link = await api.grantFamilyAccess({
    individualId: person.id, personName: "The Person", relationshipKind: "self", username: "the.person",
  });
  assert.equal(link.username, "the.person");
  await assert.rejects(() => api.grantFamilyAccess({
    individualId: person.id, personName: "The Person Again", relationshipKind: "self", username: "the.person.two",
  }), /already has their own access/);
});

// ── QA run 2 (2026-12-07) regressions ────────────────────────────────────

test("every family-activate address reaches the family page; only a whole token is usable", () => {
  const token = "c3".repeat(32);
  assert.deepEqual(familyActivationRoute(`#/family-activate/${token}`), { token, complete: true });
  const cut = familyActivationRoute(`#/family-activate/${token.slice(0, 53)}`);
  assert.deepEqual(cut, { token: token.slice(0, 53), complete: false },
    "a link cut to 53 characters is still a family link — it gets an explanation, not staff sign-in");
  assert.equal(familyActivationToken(`#/family-activate/${token.slice(0, 53)}`), undefined);
  assert.deepEqual(familyActivationRoute("#/family-activate/"), { token: "", complete: false });
  assert.deepEqual(familyActivationRoute("#/family-activate"), { token: "", complete: false });
  assert.equal(familyActivationRoute(`#/employee-activate/${token}`), undefined);
  assert.equal(familyActivationRoute("#/individuals"), undefined);
  assert.equal(FAMILY_TOKEN_LENGTH, 64);
});

test("medicine times read beside the frequency, in the page's clock style (F8-2)", () => {
  assert.equal(medicineTimesLabel(["21:00", "08:00"]), "at 8:00 AM and 9:00 PM");
  assert.equal(medicineTimesLabel(["08:00"]), "at 8:00 AM");
  assert.equal(medicineTimesLabel(["08:00", "13:00", "21:00"]), "at 8:00 AM, 1:00 PM and 9:00 PM");
  assert.equal(medicineTimesLabel([]), "");
  const home = mapViewerHome({
    profile: { fullName: "Test Person" },
    medications: [{ name: "Medone", schedule: "Twice daily", times: ["08:00", "21:00", "junk", 7] }],
  });
  assert.deepEqual(home?.medications[0].times, ["08:00", "21:00"]);
  const old = mapViewerHome({ profile: { fullName: "Test Person" }, medications: [{ name: "Medone" }] });
  assert.deepEqual(old?.medications[0].times, [], "an older server without times still maps");
});

test("Sibling is a relationship kind", () => {
  assert.ok((RELATIONSHIP_KINDS as readonly string[]).includes("sibling"));
  assert.equal(validateFamilyAccessGrant({
    individualId: "p", personName: "A Sibling", relationshipKind: "sibling", username: "a.sibling",
  }), null);
});

test("demo store: New link issues a fresh 64-char token, logs it, and the old link dead-ends on open", async () => {
  const { store, api } = setup();
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const person = store.db.individuals.find((row) => row.agencyId === admin.agencyId)!;
  const first = await api.grantFamilyAccess({
    individualId: person.id, personName: "A Sibling", relationshipKind: "sibling", username: "a.sibling",
  });
  assert.equal(first.token.length, FAMILY_TOKEN_LENGTH, "token length at issuance");
  assert.ok(store.db.audit.some((row) => row.action === "viewer.access_granted" && row.detail.includes("(sibling)")));
  assert.equal(await api.checkDemoViewerLink(first.token), true, "a fresh link opens");
  assert.equal(await api.checkDemoViewerLink(first.token.slice(0, 53)), false, "a cut-short link never opens");

  const renewed = await api.renewFamilyAccessLink(first.relationshipId);
  assert.match(renewed.token, /^[0-9a-f]{64}$/);
  assert.notEqual(renewed.token, first.token);
  assert.ok(store.db.audit.some((row) => row.action === "viewer.activation_renewed" && row.targetId === person.id
    && row.actorId === admin.userId && row.detail.includes("A Sibling")), "New link writes an Activity log entry");
  assert.equal(await api.checkDemoViewerLink(first.token), false, "the earlier link dead-ends on open");
  assert.equal(await api.checkDemoViewerLink(renewed.token), true);

  await api.activateDemoViewer(renewed.token, "a-long-family-password");
  assert.equal(await api.checkDemoViewerLink(renewed.token), false, "a used link dead-ends on open (F8-3)");
});
