import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ageOn, buildEmergencySheet, diagnosisList, emergencySheetGaps, emergencyContacts, isNoKnownAllergy, rankEmergencyContacts,
  type EmergencySheetInput,
} from "./emergencySheet";
import {
  allergiesUnchanged, formatAllergiesLabel, normalizeAllergies, normalizeProfile, type IndividualProfile,
} from "./planStack";
import { profileFromRow } from "./hostedMappers";

const person = { id: "i1", fullName: "Sample Person", dateOfBirth: "1984-12-23" } as never;

function profile(over: Partial<IndividualProfile> = {}): IndividualProfile {
  return normalizeProfile(person, {
    legalName: "Sample Quinn Person",
    goesBy: "Sam",
    dmhId: "110245",
    medicaidNumber: "MO-99887766",
    diagnosis: "Epilepsy; Cerebral palsy\nMild intellectual disability",
    allergies: [
      { allergen: "Latex", reaction: "Hives", status: "resolved" },
      { allergen: "Dust", reaction: "", status: "active" },
      { allergen: "Penicillin", reaction: "Throat swelling", status: "active", severity: "severe" },
    ],
    codeStatus: "full_code",
    communication: "Short sentences",
    mobility: "Wheelchair outside. Fall risk on stairs.",
    specializedDiet: "Pureed. Aspiration risk.",
    guardians: [
      { name: "Friend One", relationship: "Friend", phone: "573-555-0101", email: "", preferredContact: "" },
      { name: "Guardian One", relationship: "Guardian · Parent", phone: "573-555-0102", email: "", preferredContact: "" },
      { name: "No Phone", relationship: "Emergency contact", phone: "", email: "", preferredContact: "" },
      { name: "Emergency One", relationship: "Emergency contact · Sibling", phone: "573-555-0103", email: "", preferredContact: "" },
    ],
    providerContacts: [
      { id: "1", name: "Dr. Primary", role: "Primary care physician", phone: "573-555-0111", email: "", address: "", notes: "" },
      { id: "2", name: "Corner Pharmacy", role: "pharmacy", phone: "573-555-0112", email: "", address: "", notes: "" },
      { id: "3", name: "County Hospital", role: "Hospital", phone: "573-555-0113", email: "", address: "", notes: "" },
      { id: "4", name: "Dr. Teeth", role: "Dentist", phone: "573-555-0114", email: "", address: "", notes: "" },
    ],
    ...over,
  });
}

function sheetInput(over: Partial<EmergencySheetInput> = {}): EmergencySheetInput {
  return {
    name: "Sample Person", dateOfBirth: "1984-12-23", siteName: "Test House", siteAddress: "1 Main St",
    profile: profile(), medications: [], protocols: [], behaviorPlan: null,
    houseTeam: [], today: "2026-12-22", ...over,
  };
}

describe("T689 emergency sheet content", () => {
  it("counts age by birthdays, not by year", () => {
    assert.equal(ageOn("1984-12-23", "2026-12-22"), 41);
    assert.equal(ageOn("1984-12-22", "2026-12-22"), 42);
    assert.equal(ageOn("", "2026-12-22"), null);
    assert.equal(ageOn("not a date", "2026-12-22"), null);
  });

  it("lists active allergies worst first and says what is missing", () => {
    const sheet = buildEmergencySheet(sheetInput());
    assert.deepEqual(sheet.allergies.rows, [
      { allergen: "Penicillin", severity: "Severe", reaction: "Throat swelling" },
      { allergen: "Dust", severity: "Not recorded", reaction: "Not recorded" },
    ]);
    assert.equal(sheet.allergies.state, "listed");
  });

  it("never reads an empty allergy list as no allergies", () => {
    assert.equal(buildEmergencySheet(sheetInput({ profile: profile({ allergies: [] }) })).allergies.state, "not_recorded");
    const none = profile({ allergies: [{ allergen: "NKDA", reaction: "", status: "active" }] });
    assert.equal(buildEmergencySheet(sheetInput({ profile: none })).allergies.state, "none_known");
    assert.equal(isNoKnownAllergy("No known allergies"), true);
    assert.equal(isNoKnownAllergy("Nonsteroidal anti-inflammatories"), false);
    // A drug-only statement is not a statement about food or latex.
    assert.equal(buildEmergencySheet(sheetInput({ profile: none })).allergies.statement, "NKDA");
  });

  it("ranks contacts: reachable first, then emergency contact, guardian, others", () => {
    assert.deepEqual(rankEmergencyContacts(profile().guardians).map((c) => c.name),
      ["Emergency One", "Guardian One", "Friend One", "No Phone"]);
    assert.equal(buildEmergencySheet(sheetInput()).contacts.length, 3);
  });

  it("picks the primary care doctor, pharmacy and hospital only", () => {
    assert.deepEqual(buildEmergencySheet(sheetInput()).providers.map((p) => [p.kind, p.name]),
      [["Primary care", "Dr. Primary"], ["Pharmacy", "Corner Pharmacy"], ["Hospital", "County Hospital"]]);
  });

  it("falls back to another physician but never calls a dentist the primary doctor", () => {
    const only = (role: string) => buildEmergencySheet(sheetInput({ profile: profile({
      providerContacts: [{ id: "1", name: "Dr. X", role, phone: "", email: "", address: "", notes: "" }] }) })).providers.filter((row) => row.name !== "Not recorded");
    assert.equal(only("Dentist").length, 0);
    assert.equal(only("Neurologist physician").length, 0);
    assert.equal(only("Physician").length, 1);
    assert.equal(only("Family doctor").length, 1);
  });

  it("splits diagnoses without breaking one that has a comma", () => {
    assert.deepEqual(diagnosisList("Epilepsy; Diabetes, type 2\n- Asthma\n"), ["Epilepsy", "Diabetes, type 2", "Asthma"]);
  });

  it("leaves out blank sections and lists every gap once", () => {
    const bare = normalizeProfile(person, {});
    const sheet = buildEmergencySheet(sheetInput({ profile: bare }));
    assert.deepEqual(sheet.support, []);
    assert.deepEqual(sheet.providers, []);
    assert.deepEqual(sheet.contacts, []);
    assert.deepEqual(sheet.gaps, ["Photo", "Allergies", "Code status", "Emergency contact with a phone number",
      "Communication", "Mobility and fall risk", "Diet and swallowing", "Known risks", "Protocols", "Primary care doctor", "Pharmacy",
      "Hospital", "Diagnoses", "Medicines"]);
    const facts = { dateOfBirth: "1984-12-23", photo: "on_file" as const, protocols: ["Seizure protocol"], medicineCount: 1 };
    assert.deepEqual(emergencySheetGaps(profile({ risks: "Choking" }), facts), ["Severity or reaction for 1 allergy"]);
    assert.deepEqual(emergencySheetGaps(profile({ risks: "Choking" }), { ...facts, dateOfBirth: "" })[0], "Date of birth");
  });

  it("carries the behavior plan's crisis steps and the protocols on file", () => {
    const sheet = buildEmergencySheet(sheetInput({
      protocols: ["Seizure protocol", "Seizure protocol"],
      behaviorPlan: { targetBehaviors: "Hitting", interventions: "Quiet room", crisisSteps: "1. Give space" },
    }));
    const text = JSON.stringify(sheet.support);
    assert.match(text, /Seizure protocol/);
    assert.equal(text.split("Seizure protocol").length, 2, "listed once");
    assert.match(text, /Quiet room/);
    assert.match(text, /1\. Give space/);
  });

  it("says when the behavior plan could not be read", () => {
    const sheet = buildEmergencySheet(sheetInput({ behaviorPlan: "unavailable" }));
    assert.match(JSON.stringify(sheet.support), /could not be read/);
  });

  it("prints no DMH ID, Medicaid number or Social Security number", () => {
    const text = JSON.stringify(buildEmergencySheet(sheetInput({
      profile: profile({ risks: "Choking. SSN 123-45-6789. Call 573-555-0144." }) })));
    assert.ok(!text.includes("110245"));
    assert.ok(!text.includes("MO-99887766"));
    assert.ok(!text.includes("123-45-6789"));
    assert.ok(text.includes("573-555-0144"), "phone numbers stay");
  });
});

describe("T706 emergency sheet from a chart filled by plan review", () => {
  const provider = (name: string, role: string, phone = "573-555-0120") =>
    ({ id: name, name, role, phone, email: "", address: "", notes: "" });

  it("finds co-guardians that plan review filed under provider contacts", () => {
    const chart = profile({ guardians: [], providerContacts: [
      provider("Coordinator One", "Support Coordinator / Service Coordinator"),
      provider("Program One", "Residential Provider Contact / Program Manager"),
      provider("Relative One", "Aunt / Co-Guardian", ""),
      provider("Relative Two", "Cousin / Co-Guardian", "573-555-0122"),
    ] });
    const sheet = buildEmergencySheet(sheetInput({ profile: chart }));
    assert.deepEqual(sheet.contacts.map((row) => [row.name, row.phone]),
      [["Relative Two", "573-555-0122"], ["Relative One", "No phone on file"]]);
    assert.ok(!sheet.gaps.includes("Emergency contact with a phone number"));
  });

  it("only takes a provider contact as personal when the role says so", () => {
    const names = (role: string) => emergencyContacts(profile({ guardians: [], providerContacts: [provider("X", role)] })).length;
    for (const role of ["Co-Guardian", "Public guardian", "Mother", "Sister / Payee", "Emergency contact", "Conservator", "Healthcare POA", "Next of kin"]) {
      assert.equal(names(role), 1, role);
    }
    for (const role of ["Family physician", "Emergency room", "Guardian ad litem", "Guardianship attorney", "Parent educator", "House Manager", "Pharmacy", ""]) {
      assert.equal(names(role), 0, role);
    }
  });

  it("lists a person recorded in both places once, with the phone from either", () => {
    const rows = emergencyContacts(profile({
      guardians: [{ name: "Relative One", relationship: "Guardian", phone: "", email: "", preferredContact: "" }],
      providerContacts: [provider("relative  one", "Aunt / Co-Guardian", "573-555-0121")],
    }));
    assert.deepEqual(rows.map((row) => [row.name, row.relationship, row.phone]), [["Relative One", "Guardian", "573-555-0121"]]);
  });

  it("names the doctor, pharmacy and hospital that are missing next to the ones on file", () => {
    const sheet = buildEmergencySheet(sheetInput({ profile: profile({ providerContacts: [provider("Dr. Primary", "Primary Care Physician")] }) }));
    assert.deepEqual(sheet.providers.map((row) => [row.kind, row.name]),
      [["Primary care", "Dr. Primary"], ["Pharmacy", "Not recorded"], ["Hospital", "Not recorded"]]);
  });

  it("takes identifiers out of free text, wherever they were typed", () => {
    const text = JSON.stringify(buildEmergencySheet(sheetInput({
      protocols: ["Seizure protocol (DMH 110245)"],
      profile: profile({
        risks: "Medicaid ID: 12345678. MO HealthNet # AB-1234567. DCN 87654321. SSN 123456789.",
        specializedMedical: "Card reads MO-99887766.",
        communication: "Medicaid transport: 573-555-0144. Medicare 573-555-0145. Takes 1000 IU.",
      }),
    })));
    for (const secret of ["12345678", "1234567", "87654321", "123456789", "99887766", "110245"]) assert.ok(!text.includes(secret), secret);
    for (const kept of ["573-555-0144", "573-555-0145", "1000 IU", "Seizure protocol"]) assert.ok(text.includes(kept), kept);
  });

  it("says when a photo is on file but could not be read", () => {
    assert.match(buildEmergencySheet(sheetInput({ photo: "unreadable" })).gaps[0], /^Photo \(it is on the chart/);
  });
});

describe("T689 allergy severity and code status are kept", () => {
  it("keeps a known severity, drops an unknown one, and leaves old rows as they were", () => {
    assert.deepEqual(normalizeAllergies([
      { allergen: "A", reaction: "", status: "active", severity: "severe" },
      { allergen: "B", reaction: "", status: "active", severity: "bogus" },
      { allergen: "C", reaction: "", status: "active" },
    ]), [
      { allergen: "A", reaction: "", status: "active", severity: "severe" },
      { allergen: "B", reaction: "", status: "active" },
      { allergen: "C", reaction: "", status: "active" },
    ]);
  });

  it("treats a severity change as a change, and names it", () => {
    const before = [{ allergen: "A", reaction: "Rash", status: "active" as const }];
    const after = [{ ...before[0], severity: "severe" as const }];
    assert.equal(allergiesUnchanged(before, after), false);
    assert.equal(formatAllergiesLabel(after), "A (active, severe) — Rash");
    assert.equal(formatAllergiesLabel(before), "A (active) — Rash");
  });

  it("survives the hosted read", () => {
    const read = profileFromRow(person, { profile: { codeStatus: "dnr", codeStatusNote: "Red folder" } });
    assert.equal(read?.codeStatus, "dnr");
    assert.equal(read?.codeStatusNote, "Red folder");
    assert.equal(profileFromRow(person, { profile: { codeStatus: "nonsense" } })?.codeStatus, "");
  });
});
