/**
 * T522 + T523 (Abbey PM leg of PR #497, 2026-12-19).
 *
 * Pins:
 *   1. T522: Save draft runs the same duplicate gate as activation. A draft
 *      naming someone already in the agency (same legal name + date of
 *      birth, or same DMH ID) is refused until the person saving confirms a
 *      different person WITH a reason. The confirmation is Activity-logged,
 *      kept only while the name / date of birth / DMH ID are unchanged (so
 *      later saves are not re-asked), and scrubbed at activation, which
 *      still asks on its own.
 *   2. T523: names keep plain spaces. Non-breaking and other Unicode spaces
 *      fold to one plain space on create and on drafts, and never hide a
 *      duplicate.
 *   3. The hosted half (20261219150000) carries the same rules server-side.
 *
 * Test people are referred to generically.
 *
 * Run: node --import tsx --test src/data/draftDuplicateGate.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import {
  cleanPersonName,
  emptyAdmissionDetails,
  INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION,
  intakeDuplicateCheckable,
  intakeDuplicateKey,
  normalizePersonName,
  PossibleDuplicateError,
} from "./admission";
import { mapIntakeDraft, normalizeIntakeDraftFields } from "./intakeDrafts";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const migration = readFileSync(
  new URL("../../supabase/migrations/20261219150000_t522_t523_draft_duplicate_gate.sql", import.meta.url), "utf8");
const pgTap = readFileSync(new URL("../../supabase/tests/draft_duplicate_gate.sql", import.meta.url), "utf8");

const NBSP = "\u00a0";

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
  async function asRole(roleKey: string) {
    return as(s.db.memberships.find((m) => m.agencyId === agencyId && m.roleKey === roleKey)!.userId);
  }
  async function emptyHouse(name = "Test House") {
    const current = await api.getSession();
    await asRole("administrator");
    const program = s.db.programs.find((p) => p.agencyId === agencyId)!;
    const { id } = await api.createSite({ name, address: "1 Test Street", programName: program.name });
    if (current) await as(current.userId);
    return id;
  }
  return { s, api, asRole, emptyHouse };
}

const DETAILS = {
  ...emptyAdmissionDetails(),
  sex: "F",
  emergencyName: "Test Contact",
  emergencyPhone: "555-0100",
};

describe("T523: names keep plain spaces", () => {
  it("cleanPersonName folds non-breaking and other Unicode spaces and trims", () => {
    assert.equal(cleanPersonName(` Test${NBSP}Person \u2003 Example\t`), "Test Person Example");
    assert.equal(cleanPersonName(`Test\u202fPerson`), "Test Person");
    assert.equal(normalizePersonName(`TEST${NBSP}person`), "test person");
  });

  it("drafts store the legal and preferred name with plain spaces", () => {
    const fields = normalizeIntakeDraftFields({ fullName: `Test${NBSP}New${NBSP}Person`, goesBy: `T${NBSP}P` });
    assert.equal(fields.fullName, "Test New Person");
    assert.equal(fields.goesBy, "T P");
  });

  it("a new Individual is stored with plain spaces", async () => {
    const w = world();
    await w.asRole("administrator");
    const house = await w.emptyHouse();
    const { id, name } = await w.api.createIndividual({
      fullName: `Test${NBSP}New${NBSP}Person`, dateOfBirth: "1990-01-01", siteId: house, admission: DETAILS,
    });
    assert.equal(name, "Test New Person");
    assert.equal(w.s.db.individuals.find((p) => p.id === id)!.fullName, "Test New Person");
  });
});

describe("T522: duplicate gate on Save draft (local API mirrors save_intake_draft)", () => {
  async function seeded() {
    const w = world();
    await w.asRole("administrator");
    const home = await w.emptyHouse("Test House A");
    const away = await w.emptyHouse("Test House B");
    await w.api.createIndividual({
      fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: away, dmhId: "DMH-T522-1", admission: DETAILS,
    });
    return { ...w, home, away };
  }

  it("refuses an unconfirmed draft for the same name + date of birth, even with odd spacing", async () => {
    const w = await seeded();
    const before = (w.s.db.intakeDrafts ?? []).length;
    await assert.rejects(
      w.api.saveIntakeDraft({ fields: { fullName: `test${NBSP}PERSON`, dateOfBirth: "1990-01-01" } }),
      (err: unknown) => err instanceof PossibleDuplicateError && err.matches.length === 1,
    );
    assert.equal((w.s.db.intakeDrafts ?? []).length, before, "nothing is saved");
  });

  it("refuses an unconfirmed draft with the same DMH ID", async () => {
    const w = await seeded();
    await assert.rejects(
      w.api.saveIntakeDraft({ fields: { fullName: "Other Test Name", dmhId: " dmh-t522-1 " } }),
      PossibleDuplicateError,
    );
  });

  it("a partial draft (name only) still saves: no required-field wall", async () => {
    const w = await seeded();
    const draft = await w.api.saveIntakeDraft({ fields: { fullName: "Test Person" } });
    assert.equal(draft.duplicateConfirmation, null);
  });

  it("needs a real reason, then saves, logs, and is not asked again for the same identity", async () => {
    const w = await seeded();
    const fields = { fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: w.home };
    await assert.rejects(
      w.api.saveIntakeDraft({ fields, duplicateConfirmation: "no" }),
      /at least 5 characters/,
    );
    const saved = await w.api.saveIntakeDraft({ fields, duplicateConfirmation: " Different parents on the referral " });
    assert.equal(saved.duplicateConfirmation?.reason, "Different parents on the referral");
    assert.ok(saved.duplicateConfirmation?.confirmedByName);
    const logged = w.s.db.audit.filter((row) => row.action === INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].targetId, saved.id);
    assert.match(logged[0].detail, /Different parents on the referral/);

    const again = await w.api.saveIntakeDraft({
      id: saved.id, fields: { ...fields, goesBy: "TP" }, expectedUpdatedAt: saved.updatedAt,
    });
    assert.equal(again.duplicateConfirmation?.reason, "Different parents on the referral", "kept for the same identity");
    assert.equal(w.s.db.audit.filter((row) => row.action === INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION).length, 1);

    const renamed = await w.api.saveIntakeDraft({
      id: saved.id, fields: { ...fields, fullName: "Test Person Junior" }, expectedUpdatedAt: again.updatedAt,
    });
    assert.equal(renamed.duplicateConfirmation, null, "a changed identity with no match clears it");
    await assert.rejects(
      w.api.saveIntakeDraft({ id: saved.id, fields, expectedUpdatedAt: renamed.updatedAt }),
      PossibleDuplicateError,
      "changing back to the duplicate asks again",
    );
  });

  it("a house manager is gated even when the match lives at a home they cannot see", async () => {
    const w = await seeded();
    await w.asRole("house_manager");
    await assert.rejects(
      w.api.saveIntakeDraft({ fields: { fullName: "Test Person", dateOfBirth: "1990-01-01" } }),
      (err: unknown) => err instanceof PossibleDuplicateError && err.matches[0]?.visible === false,
    );
  });

  it("activation still asks in the admitter's own name, then scrubs the draft's confirmation", async () => {
    const w = await seeded();
    const fields = { fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: w.home, ...DETAILS };
    const saved = await w.api.saveIntakeDraft({ fields, duplicateConfirmation: "Different parents on the referral" });
    const activate = (confirmation?: string) =>
      w.api.createIndividual({
        fullName: fields.fullName,
        dateOfBirth: fields.dateOfBirth,
        siteId: w.home,
        admission: DETAILS,
        intakeDraftId: saved.id,
        intakeDraftUpdatedAt: saved.updatedAt,
        ...(confirmation ? { duplicateConfirmation: confirmation } : {}),
      });
    await assert.rejects(activate(), PossibleDuplicateError);
    await activate("Different parents on the referral");
    const row = w.s.db.intakeDrafts!.find((d) => d.id === saved.id)!;
    assert.equal(row.status, "activated");
    assert.equal(row.duplicateConfirmedReason, null);
    assert.equal(row.duplicateConfirmedKey, null);
  });
});

describe("T522: shared rules", () => {
  it("only checks once the form names someone", () => {
    assert.equal(intakeDuplicateCheckable({ fullName: "Test Person", dateOfBirth: "" }), false);
    assert.equal(intakeDuplicateCheckable({ fullName: "Test Person", dateOfBirth: "1990-01" }), false);
    assert.equal(intakeDuplicateCheckable({ fullName: "Test Person", dateOfBirth: "1990-01-01" }), true);
    assert.equal(intakeDuplicateCheckable({ fullName: "", dateOfBirth: "", dmhId: "DMH-1" }), true);
    assert.equal(intakeDuplicateCheckable({ fullName: `${NBSP} `, dateOfBirth: "1990-01-01" }), false);
  });

  it("the confirmation key ignores case and spacing but not identity", () => {
    const key = intakeDuplicateKey({ fullName: "Test Person", dateOfBirth: "1990-01-01", dmhId: "DMH-1" });
    assert.equal(intakeDuplicateKey({ fullName: ` test${NBSP}PERSON `, dateOfBirth: "1990-01-01", dmhId: " dmh-1 " }), key);
    assert.notEqual(intakeDuplicateKey({ fullName: "Test Person", dateOfBirth: "1990-01-02", dmhId: "DMH-1" }), key);
  });

  it("maps the hosted draft confirmation (absent → null)", () => {
    const base = { id: "d1", fields: {}, updated_at: "2026-12-19T10:00:00Z" };
    assert.equal(mapIntakeDraft(base).duplicateConfirmation, null);
    assert.equal(mapIntakeDraft({ ...base, duplicate_confirmation: null }).duplicateConfirmation, null);
    assert.deepEqual(
      mapIntakeDraft({
        ...base,
        duplicate_confirmation: { reason: "Different parents", confirmed_by_name: "Test Admin", confirmed_at: "2026-12-19T10:00:00Z" },
      }).duplicateConfirmation,
      { reason: "Different parents", confirmedByName: "Test Admin", confirmedAt: "2026-12-19T10:00:00Z" },
    );
  });
});

describe("T522 + T523: hosted enforcement (20261219150000)", () => {
  it("folds the same Unicode spaces as JavaScript's \\s, on every name write", () => {
    assert.match(migration, /\\u00a0/);
    assert.match(migration, /create or replace function private\.normalize_person_name\(p_name text\)[\s\S]*?private\.clean_person_name/);
    assert.match(migration, /create trigger individuals_clean_full_name\s+before insert or update of full_name on public\.individuals/);
    assert.match(migration, /update public\.individuals\s+set full_name = private\.clean_person_name\(full_name\)/);
  });

  it("save_intake_draft runs the activation matcher and refuses an unconfirmed duplicate", () => {
    const body = migration.slice(migration.indexOf("create or replace function public.save_intake_draft("));
    assert.match(body.slice(0, 1500), /private\.can_save_intake_draft\(v_agency_id\)/);
    assert.match(body, /p_duplicate_confirmation text default null/);
    assert.match(body, /from private\.individual_duplicate_matches\(/);
    assert.match(body, /hint = 'possible_duplicate'/);
    assert.match(body, /'intake_draft\.duplicate_confirmed'/);
    assert.match(migration, /drop function if exists public\.save_intake_draft\(uuid, jsonb, timestamptz\);/);
    assert.match(migration, /grant execute on function public\.save_intake_draft\(uuid, jsonb, timestamptz, text\) to authenticated;/);
  });

  it("the refusal text is the one the client recognises", () => {
    assert.ok(migration.includes("is already in your agency. Check them first."));
  });

  it("activation scrubs the confirmation", () => {
    assert.match(migration, /create trigger intake_drafts_scrub_duplicate_confirmation\s+before update on public\.intake_drafts\s+for each row\s+when \(new\.status = 'activated'\)/);
  });

  it("has a pgTAP suite with a matching plan", () => {
    const planned = Number(/select plan\((\d+)\)/.exec(pgTap)?.[1]);
    const asserted = (pgTap.match(/^select (is|isnt|throws_ok|lives_ok)\(/gm) ?? []).length;
    assert.equal(asserted, planned);
  });
});
