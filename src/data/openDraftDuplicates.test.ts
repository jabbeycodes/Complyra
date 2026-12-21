/**
 * T565 + T610 (2026-12-21): duplicate protection covers open intake drafts.
 *
 * Pins:
 *   1. An open intake draft naming the same person (legal name + date of
 *      birth, or DMH ID) is a possible duplicate at Save draft and at
 *      activation, with the same deliberate "different person" override.
 *      The draft being saved or activated is never its own match.
 *   2. T565: once one of two drafts for a person is admitted, the other draft
 *      stays (never deleted or merged) and the drafts list flags it as
 *      "already on the roster" instead of "Ready to activate".
 *   3. T610: likely matches (same first + last name and date of birth with a
 *      different middle name, or the same name with a different date of
 *      birth) are surfaced from the caller's own roster, never blocking.
 *   4. The hosted half (20261221120000) carries the same rules server-side.
 *
 * Test people are referred to generically.
 *
 * Run: node --import tsx --test src/data/openDraftDuplicates.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import {
  emptyAdmissionDetails,
  findLikelyMatches,
  mapDuplicateMatch,
  PossibleDuplicateError,
} from "./admission";
import { intakeDraftDuplicateState, mapIntakeDraft } from "./intakeDrafts";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const migration = readFileSync(
  new URL("../../supabase/migrations/20261221120000_t565_t610_open_draft_duplicates.sql", import.meta.url), "utf8");
const pgTap = readFileSync(new URL("../../supabase/tests/open_draft_duplicates.sql", import.meta.url), "utf8");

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
  async function emptyHouse(name: string) {
    const program = s.db.programs.find((p) => p.agencyId === agencyId)!;
    const { id } = await api.createSite({ name, address: "1 Test Street", programName: program.name });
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

async function seeded() {
  const w = world();
  await w.asRole("administrator");
  const home = await w.emptyHouse("Test House A");
  return { ...w, home };
}

describe("T565: an open draft for the same person is a possible duplicate", () => {
  it("the pre-save check finds the other open draft, never the draft being edited", async () => {
    const w = await seeded();
    const first = await w.api.saveIntakeDraft({ fields: { fullName: "Draft Test Person", dateOfBirth: "1980-03-03" } });
    const found = await w.api.checkIndividualDuplicates({ fullName: "draft  test PERSON", dateOfBirth: "1980-03-03" });
    assert.equal(found.length, 1);
    assert.equal(found[0].kind, "draft");
    assert.equal(found[0].draftId, first.id);
    assert.ok(found[0].startedByName, "says who started it");
    const self = await w.api.checkIndividualDuplicates({
      fullName: "Draft Test Person", dateOfBirth: "1980-03-03", excludeDraftId: first.id,
    });
    assert.equal(self.length, 0, "a draft is never its own match");
  });

  it("Save draft refuses a second unconfirmed draft, then saves it with a reason and logs the match", async () => {
    const w = await seeded();
    const fields = { fullName: "Draft Test Person", dateOfBirth: "1980-03-03" };
    const first = await w.api.saveIntakeDraft({ fields });
    const before = w.s.db.intakeDrafts!.length;
    await assert.rejects(
      w.api.saveIntakeDraft({ fields }),
      (err: unknown) => err instanceof PossibleDuplicateError && err.matches[0]?.kind === "draft",
    );
    assert.equal(w.s.db.intakeDrafts!.length, before, "nothing is saved");
    const second = await w.api.saveIntakeDraft({ fields, duplicateConfirmation: "Twin sibling, different DMH number" });
    assert.equal(second.duplicateConfirmation?.reason, "Twin sibling, different DMH number");
    const logged = w.s.db.audit.find((row) => row.action === "intake_draft.duplicate_confirmed" && row.targetId === second.id)!;
    assert.deepEqual((logged.metadata as { matches: unknown[] }).matches, [{ intake_draft_id: first.id, match: "name_dob" }]);
  });

  it("re-saving a draft does not match itself", async () => {
    const w = await seeded();
    const fields = { fullName: "Draft Test Person", dateOfBirth: "1980-03-03" };
    const first = await w.api.saveIntakeDraft({ fields });
    const again = await w.api.saveIntakeDraft({ id: first.id, fields: { ...fields, goesBy: "DTP" }, expectedUpdatedAt: first.updatedAt });
    assert.equal(again.fields.goesBy, "DTP");
    assert.deepEqual(again.possibleDuplicates, []);
  });

  it("adding by hand while an open draft names the same person asks first", async () => {
    const w = await seeded();
    await w.api.saveIntakeDraft({ fields: { fullName: "Draft Test Person", dmhId: "DMH-T565-9" } });
    await assert.rejects(
      w.api.createIndividual({
        fullName: "Someone Else Entirely", dateOfBirth: "1990-09-09", siteId: w.home, dmhId: " dmh-t565-9 ", admission: DETAILS,
      }),
      (err: unknown) => err instanceof PossibleDuplicateError && err.matches[0]?.reason === "dmh_id",
    );
  });

  it("activating one of two drafts asks, then leaves the other flagged as already on the roster (never deleted)", async () => {
    const w = await seeded();
    const fields = { fullName: "Draft Test Person", dateOfBirth: "1980-03-03", siteId: w.home, ...DETAILS };
    const first = await w.api.saveIntakeDraft({ fields });
    const second = await w.api.saveIntakeDraft({ fields, duplicateConfirmation: "Twin sibling, different DMH number" });
    // The list now says each draft has a possible duplicate.
    const listed = await w.api.listIntakeDrafts();
    const firstListed = listed.find((d) => d.id === first.id)!;
    assert.equal(intakeDraftDuplicateState(firstListed).state, "other_draft");
    assert.equal(intakeDraftDuplicateState(listed.find((d) => d.id === second.id)!).state, "confirmed");

    const activate = (confirmation?: string) =>
      w.api.createIndividual({
        fullName: fields.fullName, dateOfBirth: fields.dateOfBirth, siteId: w.home, admission: DETAILS,
        intakeDraftId: first.id, intakeDraftUpdatedAt: first.updatedAt,
        ...(confirmation ? { duplicateConfirmation: confirmation } : {}),
      });
    await assert.rejects(activate(), PossibleDuplicateError, "activation asks while the other draft is open");
    const { id } = await activate("Twin sibling, different DMH number");

    const leftover = w.s.db.intakeDrafts!.find((d) => d.id === second.id)!;
    assert.equal(leftover.status, "draft", "the other draft is never deleted or merged");
    const after = (await w.api.listIntakeDrafts()).find((d) => d.id === second.id)!;
    assert.equal(after.possibleDuplicates?.[0]?.kind, "individual");
    assert.equal(after.possibleDuplicates?.[0]?.individualId, id);
  });

  it("a leftover draft for someone admitted another way reads 'on the roster', not 'Ready to activate'", () => {
    const state = intakeDraftDuplicateState({
      duplicateConfirmation: null,
      possibleDuplicates: [
        mapDuplicateMatch({ kind: "individual", visible: true, individual_id: "i1", full_name: "Test Person", date_of_birth: "1990-01-15", site_name: "Home", match: "name_dob" }),
      ],
    });
    assert.equal(state.state, "on_roster");
    assert.equal(intakeDraftDuplicateState({ duplicateConfirmation: null, possibleDuplicates: [] }).state, "none");
    assert.equal(intakeDraftDuplicateState({ duplicateConfirmation: null }).state, "none", "pre-migration rows have no flag");
  });
});

describe("hosted JSON mapping", () => {
  it("maps draft and individual matches, hiding what the caller cannot see", () => {
    const draft = mapDuplicateMatch({
      kind: "draft", visible: true, intake_draft_id: "d1", full_name: "Test Person", date_of_birth: "1990-01-15",
      site_name: "", started_by_name: "A Manager", started_at: "2026-12-21T15:00:00Z", match: "name_dob",
    });
    assert.equal(draft.kind, "draft");
    assert.equal(draft.draftId, "d1");
    assert.equal(draft.individualId, null);
    assert.equal(draft.startedByName, "A Manager");
    const hidden = mapDuplicateMatch({ kind: "draft", visible: false, intake_draft_id: "d2", full_name: "Leak", match: "dmh_id" });
    assert.equal(hidden.draftId, null);
    assert.equal(hidden.name, "");
    const legacy = mapDuplicateMatch({ visible: true, individual_id: "i1", full_name: "Test Person", match: "name_dob" });
    assert.equal(legacy.kind, "individual", "the older RPC's rows are live Individuals");
  });

  it("a draft row carries its possible duplicates", () => {
    const draft = mapIntakeDraft({
      id: "d1", fields: { fullName: "Test Person" },
      possible_duplicates: [{ kind: "individual", visible: false, match: "name_dob" }],
    });
    assert.equal(draft.possibleDuplicates?.length, 1);
    assert.equal(mapIntakeDraft({ id: "d2", fields: {} }).possibleDuplicates?.length, 0);
  });
});

describe("T610: likely matches are shown, never blocking", () => {
  const roster = [
    { id: "a", name: "Test Anne Person", site: "Home A", dateOfBirth: "1990-01-15" },
    { id: "b", name: "Test Person", site: "Home B", dateOfBirth: "1991-02-02" },
    { id: "c", name: "Other Name", site: "Home C", dateOfBirth: "1990-01-15" },
  ];

  it("finds the same first + last name and date of birth with a different middle name", () => {
    const found = findLikelyMatches(roster, { fullName: "test person", dateOfBirth: "1990-01-15" });
    assert.deepEqual(found.map((m) => [m.individualId, m.reason]), [
      ["a", "similar_name_same_dob"],
      ["b", "same_name_other_dob"],
    ]);
  });

  it("leaves exact matches to the duplicate gate and ignores unrelated people", () => {
    assert.deepEqual(findLikelyMatches(roster, { fullName: "Test Person", dateOfBirth: "1991-02-02" }), []);
    assert.deepEqual(findLikelyMatches(roster, { fullName: "Nobody Here", dateOfBirth: "1990-01-15" }), []);
  });

  it("says nothing until the name and a full date of birth are entered", () => {
    assert.deepEqual(findLikelyMatches(roster, { fullName: "Test Person", dateOfBirth: "1990-01" }), []);
    assert.deepEqual(findLikelyMatches(roster, { fullName: "", dateOfBirth: "1990-01-15" }), []);
  });
});

describe("hosted half (20261221120000)", () => {
  it("adds the open-draft matcher and the combined pre-save check", () => {
    assert.match(migration, /create or replace function private\.intake_open_draft_matches\(/);
    assert.match(migration, /create or replace function public\.check_intake_duplicates\(/);
    assert.match(migration, /grant execute on function public\.check_intake_duplicates\(text, date, text, uuid\) to authenticated/);
    assert.doesNotMatch(migration, /create or replace function public\.check_individual_duplicates/,
      "the older check is left unchanged for older clients");
  });

  it("gates Save draft and activation on other open drafts, excluding the draft itself", () => {
    assert.match(migration, /private\.intake_all_duplicate_matches\(\s*v_agency_id,[\s\S]*?p_draft_id\);/);
    assert.match(migration, /new\.agency_id, new\.full_name, new\.date_of_birth, new\.admission_dmh_id, new\.id, new\.intake_draft_id\)/);
    assert.match(migration, /and d\.status = 'draft'/);
  });

  it("the drafts list carries possible_duplicates; nothing is deleted", () => {
    assert.match(migration, /'possible_duplicates', case/);
    assert.doesNotMatch(migration, /delete from public\.intake_drafts/i);
    assert.doesNotMatch(migration, /update public\.intake_drafts\s+set status/i);
  });

  it("pgTAP covers the same rules", () => {
    assert.match(pgTap, /select plan\(20\);/);
    assert.match(pgTap, /A draft is never its own match/);
    assert.match(pgTap, /The other draft is never deleted or merged automatically/);
  });
});
