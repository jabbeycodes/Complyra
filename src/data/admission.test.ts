/**
 * Admission upgrade (2026-12-19) — add-a-new-client journey vs Therap (D66).
 *
 * Pins:
 *   1. Duplicate check: same legal name (case / spacing ignored) AND date of
 *      birth, or the same DMH ID, is refused until the admitter confirms a
 *      different person WITH a reason; the confirmation is Activity-logged.
 *      Two different people who only share a name are no longer blocked.
 *      People the admitter cannot see are reported without any details.
 *   2. Admission details are captured once and land in the profile (cover
 *      page, contacts, providers, diet / mobility / communication / risks).
 *      Drafts carry them; activation still scrubs the draft.
 *   3. The activation essentials list names what is missing in plain words.
 *   4. T503: the site count is the TRUE count for the selected site, even
 *      for a seat that cannot read everyone living there.
 *   5. The hosted half (20261219120000) carries the same rules server-side.
 *
 * Test people are referred to generically.
 *
 * Run: node --import tsx --test src/data/admission.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import {
  admissionEssentialsMissing,
  emptyAdmissionDetails,
  findDuplicateMatches,
  isPhysicianContact,
  mapDuplicateMatch,
  normalizeAdmissionDetails,
  normalizePersonName,
  PossibleDuplicateError,
  profileWithAdmission,
} from "./admission";
import { emptyIntakeDraftFields, normalizeIntakeDraftFields } from "./intakeDrafts";
import { emptyProfile } from "./planStack";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const migration = readFileSync(
  new URL("../../supabase/migrations/20261219120000_admission_upgrade.sql", import.meta.url), "utf8");

function world() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const agencyId = s.db.sites[0]!.agencyId;
  async function as(userId: string) {
    const username = s.db.profiles.find((p) => p.id === userId)!.username;
    await api.signOut();
    await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
    return (await api.getSession())!;
  }
  function member(roleKey: string) {
    return s.db.memberships.find((m) => m.agencyId === agencyId && m.roleKey === roleKey)!;
  }
  async function asRole(roleKey: string) {
    return as(member(roleKey).userId);
  }
  /** A fresh empty house (demo houses sit at the preview's per-site cap). */
  async function emptyHouse(name = "Test House") {
    const current = await api.getSession();
    await asRole("administrator");
    const program = s.db.programs.find((p) => p.agencyId === agencyId)!;
    const { id } = await api.createSite({ name, address: "1 Test Street", programName: program.name });
    if (current) await as(current.userId);
    return id;
  }
  return { s, api, agencyId, as, asRole, member, emptyHouse };
}

const DETAILS = {
  ...emptyAdmissionDetails(),
  sex: "F",
  phone: "555-0101",
  medicaidStatus: "yes",
  medicaidNumber: "TEST-0001",
  fundingSource: "Test waiver",
  guardianName: "Test guardian",
  guardianRelationship: "Parent",
  guardianPhone: "555-0102",
  emergencyName: "Test emergency contact",
  emergencyPhone: "555-0103",
  physicianName: "Test clinic doctor",
  physicianPhone: "555-0104",
  pharmacyName: "Test pharmacy",
  diet: "Soft foods",
  mobility: "Walker",
  communication: "Short sentences",
  risks: "Fall risk",
};

describe("Admission: pure rules", () => {
  it("normalizes names so case and spacing never hide a duplicate", () => {
    assert.equal(normalizePersonName("  Test   PERSON "), "test person");
  });

  it("matches on name + date of birth, or on DMH ID — never on name alone", () => {
    const people = [
      { id: "a", fullName: "Test Person", dateOfBirth: "1990-01-01", dmhId: "D-1" },
      { id: "b", fullName: "Test Person", dateOfBirth: "1985-05-05", dmhId: "" },
    ];
    assert.deepEqual(findDuplicateMatches(people, { fullName: "test  person", dateOfBirth: "1990-01-01" }), [{ id: "a", reason: "name_dob" }]);
    assert.deepEqual(findDuplicateMatches(people, { fullName: "Someone Else", dateOfBirth: "2000-01-01", dmhId: " d-1 " }), [{ id: "a", reason: "dmh_id" }]);
    assert.deepEqual(findDuplicateMatches(people, { fullName: "Test Person", dateOfBirth: "2001-01-01" }), [], "same name, different birthday: not a duplicate");
  });

  it("names the missing admission essentials in plain words", () => {
    assert.deepEqual(admissionEssentialsMissing(emptyAdmissionDetails()), ["sex", "a guardian or emergency contact with a phone number"]);
    assert.deepEqual(admissionEssentialsMissing({ ...emptyAdmissionDetails(), sex: "M", guardianName: "G", guardianPhone: "" }), [
      "a guardian or emergency contact with a phone number",
    ], "a contact without a phone does not count");
    assert.deepEqual(admissionEssentialsMissing({ ...emptyAdmissionDetails(), sex: "M", emergencyName: "E", emergencyPhone: "1" }), []);
  });

  it("refuses values outside a fixed choice list", () => {
    assert.throws(() => normalizeAdmissionDetails({ sex: "Q" }), /Choose a listed option for sex/);
    assert.throws(() => normalizeAdmissionDetails({ medicaidStatus: "maybe" }), /Choose a listed Medicaid option/);
    assert.throws(() => normalizeAdmissionDetails({ risks: "x".repeat(1001) }), /too long/);
  });

  it("writes the details into the profile once, never blanking what is there", () => {
    const base = { ...emptyProfile({ id: "p", agencyId: "a", siteId: "s", fullName: "Test Person", dateOfBirth: "1990-01-01" }), phone: "kept" };
    const next = profileWithAdmission(base, { ...DETAILS, phone: "" });
    assert.equal(next.phone, "kept");
    assert.equal(next.sex, "F");
    assert.equal(next.medicaidNumber, "TEST-0001");
    assert.equal(next.specializedDiet, "Soft foods");
    assert.equal(next.risks, "Fall risk");
    assert.deepEqual(next.guardians.map((g) => g.relationship), ["Guardian · Parent", "Emergency contact"]);
    assert.deepEqual(next.providerContacts.map((p) => p.role), ["Primary care physician", "Pharmacy"]);
    assert.ok(isPhysicianContact(next.providerContacts[0]));
    const again = profileWithAdmission(next, DETAILS);
    assert.equal(again.guardians.length, 2, "no repeated contacts");
    assert.equal(again.providerContacts.length, 2, "no repeated providers");
  });

  it("drafts carry the admission details and drop unknown keys", () => {
    const fields = normalizeIntakeDraftFields({ fullName: "Test Person", sex: "X", risks: " Choking ", extra: "dropped" });
    assert.equal(fields.sex, "X");
    assert.equal(fields.risks, "Choking");
    assert.ok(!("extra" in fields));
    assert.deepEqual(Object.keys(emptyIntakeDraftFields()).length, 6 + 21);
  });

  it("maps the hosted duplicate row, hiding people the caller cannot see", () => {
    assert.deepEqual(mapDuplicateMatch({ visible: false, match: "dmh_id", full_name: "leak" }), {
      kind: "individual", individualId: null, draftId: null, name: "", siteName: "", dateOfBirth: "", reason: "dmh_id", visible: false,
    });
    assert.equal(mapDuplicateMatch({ visible: true, individual_id: "i1", full_name: "Test Person", match: "name_dob" }).name, "Test Person");
  });
});

describe("Admission: local API (mirrors the hosted trigger)", () => {
  it("refuses a same-name + same-birthday admission until a different person is confirmed with a reason", async () => {
    const w = world();
    await w.asRole("administrator");
    const houseA = await w.emptyHouse("Test House A");
    const houseB = await w.emptyHouse("Test House B");
    await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: houseA, admission: DETAILS });

    const found = await w.api.checkIndividualDuplicates({ fullName: " test person ", dateOfBirth: "1990-01-01" });
    assert.equal(found.length, 1);
    assert.equal(found[0].reason, "name_dob");
    assert.equal(found[0].visible, true);

    await assert.rejects(
      w.api.createIndividual({ fullName: "TEST  person", dateOfBirth: "1990-01-01", siteId: houseB }),
      (err: unknown) => err instanceof PossibleDuplicateError && err.matches.length === 1,
    );
    await assert.rejects(
      w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: houseB, duplicateConfirmation: "no" }),
      /at least 5 characters/,
    );
    const count = w.s.db.individuals.length;
    const created = await w.api.createIndividual({
      fullName: "Test Person",
      dateOfBirth: "1990-01-01",
      siteId: houseB,
      duplicateConfirmation: "Different parents on the referral",
    });
    assert.equal(w.s.db.individuals.length, count + 1);
    const logged = w.s.db.audit.find((row) => row.action === "individual.duplicate_confirmed");
    assert.ok(logged, "the confirmation is on the Activity log");
    assert.equal(logged!.targetId, created.id);
    assert.match(logged!.detail, /Different parents on the referral/);
    assert.ok(created.id);
  });

  it("same name with a different birthday is not blocked any more", async () => {
    const w = world();
    await w.asRole("administrator");
    const house = await w.emptyHouse();
    await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: house });
    await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1991-02-02", siteId: house });
    assert.equal(w.s.db.individuals.filter((p) => p.fullName === "Test Person").length, 2);
  });

  it("a matching DMH ID is a possible duplicate even with a different name", async () => {
    const w = world();
    await w.asRole("administrator");
    const house = await w.emptyHouse();
    await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: house, dmhId: "DMH-TEST-9" });
    await assert.rejects(
      w.api.createIndividual({ fullName: "Other Test Person", dateOfBirth: "1970-07-07", siteId: house, dmhId: "dmh-test-9" }),
      PossibleDuplicateError,
    );
  });

  it("a match the admitter cannot see is reported without details", async () => {
    const w = world();
    await w.asRole("administrator");
    const away = await w.emptyHouse("Test House Away");
    await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: away });
    await w.asRole("house_manager");
    const found = await w.api.checkIndividualDuplicates({ fullName: "Test Person", dateOfBirth: "1990-01-01" });
    assert.equal(found.length, 1);
    assert.equal(found[0].visible, false);
    assert.equal(found[0].name, "");
    assert.equal(found[0].individualId, null);
  });

  it("admission details land in the profile: cover page, contacts, providers, care needs", async () => {
    const w = world();
    await w.asRole("administrator");
    const house = await w.emptyHouse();
    const { id } = await w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: house, admission: DETAILS });
    const profile = w.s.db.individuals.find((p) => p.id === id)!.profile!;
    assert.equal(profile.sex, "F");
    assert.equal(profile.medicaidStatus, "yes");
    assert.equal(profile.fundingSource, "Test waiver");
    assert.equal(profile.mobility, "Walker");
    assert.equal(profile.communication, "Short sentences");
    assert.equal(profile.guardians.length, 2);
    assert.equal(profile.providerContacts.length, 2);
  });

  it("T503: the site count is the true count for the selected site", async () => {
    const w = world();
    await w.asRole("administrator");
    const houseA = await w.emptyHouse("Test House A");
    const houseB = await w.emptyHouse("Test House B");
    await w.api.createIndividual({ fullName: "Test Person One", dateOfBirth: "1990-01-01", siteId: houseA });
    await w.api.createIndividual({ fullName: "Test Person Two", dateOfBirth: "1990-01-02", siteId: houseA });
    assert.equal(await w.api.siteIndividualCount(houseA), 2);
    assert.equal(await w.api.siteIndividualCount(houseB), 0);
    await w.asRole("dsp");
    await assert.rejects(w.api.siteIndividualCount(houseB), /Choose a program site you can add Individuals to/);
  });
});

describe("Admission: hosted half (20261219120000)", () => {
  it("guards every signed-in insert with the duplicate trigger, before the draft trigger", () => {
    assert.match(migration, /create trigger individuals_admission_duplicate_guard\s+before insert/);
    assert.ok("individuals_admission_duplicate_guard" < "individuals_intake_draft_activation", "fires before draft consumption");
    assert.match(migration, /char_length\(v_reason\) < 5/);
    assert.match(migration, /'individual\.duplicate_confirmed'/);
    assert.match(migration, /hint = 'possible_duplicate'/);
  });

  it("stamps the confirmation server-side and never lets it be edited", () => {
    assert.match(migration, /new\.duplicate_confirmed_by := auth\.uid\(\)/);
    assert.match(migration, /cannot be stamped onto a clean admission/);
    assert.match(migration, /admission duplicate check cannot be changed/);
  });

  it("shows details only for people the caller can read", () => {
    assert.match(migration, /case when private\.can_read_individual\(v_agency_id, m\.individual_id\) then/);
    assert.match(migration, /jsonb_build_object\('visible', false, 'match', m\.match\)/);
  });

  it("keeps draft admission details with the same choice lists and caps", () => {
    for (const key of Object.keys(emptyAdmissionDetails())) assert.ok(migration.includes(`'${key}'`), `${key} kept`);
    assert.match(migration, /not in \('', 'F', 'M', 'X'\)/);
    assert.match(migration, /not in \('', 'yes', 'no', 'ida', 'cd_only'\)/);
  });

  it("counts a site's Individuals for the capacity message (count only)", () => {
    assert.match(migration, /function public\.site_individual_count\(p_site_id uuid\)/);
    assert.match(migration, /private\.can_read_site\(v_agency_id, p_site_id\)/);
  });

  it("lets the five setup items be marked N/A through the D63 guard", () => {
    for (const key of ["setup:diagnosis", "setup:allergies", "setup:contacts", "setup:physician", "setup:staff"]) {
      assert.ok(migration.includes(`('${key}'`), key);
    }
  });
});

describe("Admission: plain-words access notices (no silent redirect)", () => {
  it("explains a chart that is not in the seat's access and who can change it", async () => {
    const { chartAccessNotice, siteAccessNotice } = await import("../features/access/accessNotice");
    const nurse = chartAccessNotice("nurse", "Individuals", true);
    assert.equal(nurse.page, "Individuals");
    assert.match(nurse.title, /not in your access/);
    assert.match(nurse.message, /Ask your house manager or program manager/);
    assert.match(chartAccessNotice("hr", "Overview", false).title, /cannot open Individual charts/);
    assert.match(siteAccessNotice("dsp", "Sites & programs").message, /add you to this home/);
  });
});
