/**
 * D62 (founder ruling 2026-12-17, closes T17) — Intake drafts.
 *
 * Pins:
 *   1. A saved draft is NOT a live Individual: it is on no roster, moves no
 *      site count or score, and creates no obligation (renewals, checklists,
 *      requirements).
 *   2. Resume restores what was entered; saving changes updates the same
 *      draft (no second row).
 *   3. Discard removes the draft and its details.
 *   4. Activation from a draft creates exactly one live Individual; the
 *      draft cannot be activated twice.
 *   5. An ungranted seat cannot save or activate (the data layer refuses);
 *      a per-person grant opens it and a revoke closes it again.
 *   6. Every create / save / discard / activation is Activity-logged with
 *      the actor and without the prospective Individual's details.
 *   7. The hosted half (20261218180000) carries the same rules server-side.
 *
 * Test people are referred to generically.
 *
 * Run: node --import tsx --test src/data/intakeDrafts.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import {
  PERMISSION_KEYS,
  ROLE_TEMPLATES,
  canActivateIntake,
  canSaveIntakeDraft,
  defaultPermissions,
} from "./permissions";
import { INTAKE_GRANT_KEYS, PIPELINE_GRANTABLE_KEYS } from "./ispConfiguration";
import { pageVisible } from "./status";
import {
  INTAKE_DRAFT_ACTIONS,
  emptyIntakeDraftFields,
  intakeDraftMissing,
  intakeDraftSaveProblem,
  intakeDraftTitle,
  mapIntakeDraft,
} from "./intakeDrafts";
import { centralTodayIso } from "./menuRecords";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

const migration = readFileSync(
  new URL("../../supabase/migrations/20261218180000_d62_intake_drafts.sql", import.meta.url), "utf8");
const seed = readFileSync(
  new URL("../../supabase/migrations/20261218180100_d62_intake_permission_seed.sql", import.meta.url), "utf8");

/** Fictional intake details (not a real person). */
const PARTIAL = { fullName: "Test Intake Person", goesBy: "", dateOfBirth: "", dmhId: "", siteId: "", enrolledOn: "" };

function world() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const agencyId = s.db.sites[0]!.agencyId;
  const site = s.db.sites.find((x) => x.agencyId === agencyId)!;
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
  /** An empty test house (demo houses sit at the preview's per-site cap). */
  async function emptyHouse() {
    const current = await api.getSession();
    await asRole("administrator");
    const program = s.db.programs.find((p) => p.agencyId === agencyId)!;
    const { id } = await api.createSite({ name: "Test House", address: "1 Test Street", programName: program.name });
    if (current) await as(current.userId);
    return id;
  }
  return { s, api, site, agencyId, as, asRole, member, emptyHouse };
}

/** Everything a live-record surface reads, for before / after comparison. */
async function liveSnapshot(w: ReturnType<typeof world>) {
  const session = (await w.api.getSession())!;
  const ws = await w.api.loadWorkspace(session);
  return JSON.stringify({
    individuals: w.s.db.individuals.map((p) => p.id),
    renewals: w.s.db.clinicalRenewals.length,
    rosterIds: ws.individuals.map((p) => p.id),
    sites: ws.sites,
    requirements: (ws as unknown as { requirements?: unknown[] }).requirements?.length ?? null,
  });
}

describe("D62: the two intake capabilities are grantable permissions", () => {
  it("are named permissions with the Intake-running seats as defaults", () => {
    for (const key of ["intake.save_draft", "intake.activate"] as const) {
      assert.ok(PERMISSION_KEYS.includes(key));
      assert.deepEqual(
        ROLE_TEMPLATES.filter((t) => t.permissions[key]).map((t) => t.key).sort(),
        ["administrator", "house_manager", "nurse", "program_manager"],
      );
    }
  });

  it("are grantable per person through the logged grant path", () => {
    assert.deepEqual([...INTAKE_GRANT_KEYS], ["intake.save_draft", "intake.activate"]);
    for (const key of INTAKE_GRANT_KEYS) assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(key));
    assert.match(migration, /'intake\.save_draft', 'intake\.activate'\]\) then\s+raise exception 'That permission cannot be granted here\.'/);
  });

  it("read the session permissions, never the role name", () => {
    assert.equal(canSaveIntakeDraft({ role: "dsp", permissions: defaultPermissions("dsp") }), false);
    assert.equal(canSaveIntakeDraft({ role: "dsp", permissions: { ...defaultPermissions("dsp"), "intake.save_draft": true } }), true);
    assert.equal(canActivateIntake({ role: "nurse", permissions: { ...defaultPermissions("nurse"), "intake.activate": false } }), false,
      "an agency that switched it off is obeyed");
  });

  it("the Intake page follows the capabilities", () => {
    const base = { userId: "u", agencyId: "a", siteId: null } as unknown as appTypes.SessionUser;
    assert.equal(pageVisible({ ...base, roleKey: "dsp", role: "dsp", permissions: defaultPermissions("dsp") } as appTypes.SessionUser, "Intake"), false);
    assert.equal(pageVisible({ ...base, roleKey: "dsp", role: "dsp", permissions: { ...defaultPermissions("dsp"), "intake.save_draft": true } } as appTypes.SessionUser, "Intake"), true);
    assert.equal(pageVisible({ ...base, roleKey: "program_manager", role: "manager", permissions: defaultPermissions("program_manager") } as appTypes.SessionUser, "Intake"), true);
  });

  it("seed through the generated permission seed refresh", () => {
    for (const role of ["administrator", "house_manager", "program_manager", "nurse"]) {
      assert.match(seed, new RegExp(`\\('${role}', [^\\n]*"intake\\.save_draft":true[^\\n]*"intake\\.activate":true`));
    }
    for (const role of ["dsp", "hr", "auditor"]) {
      assert.match(seed, new RegExp(`\\('${role}', [^\\n]*"intake\\.save_draft":false[^\\n]*"intake\\.activate":false`));
    }
  });
});

describe("D62: pure draft rules", () => {
  it("allows partial details but refuses an empty or wrong draft", () => {
    const today = centralTodayIso();
    assert.equal(intakeDraftSaveProblem(emptyIntakeDraftFields(), today), "Enter at least one detail before saving a draft.");
    assert.equal(intakeDraftSaveProblem({ ...PARTIAL }, today), null, "a name alone is a valid draft");
    assert.equal(intakeDraftSaveProblem({ ...PARTIAL, dateOfBirth: "2026-02-31" }, today), "Enter a valid date, or leave it blank for now.");
    assert.equal(intakeDraftSaveProblem({ ...PARTIAL, dateOfBirth: "2999-01-01" }, today), "Date of birth cannot be in the future.");
  });

  it("names what activation still needs, and never invents a name", () => {
    assert.deepEqual(intakeDraftMissing(emptyIntakeDraftFields()), ["legal name", "date of birth", "program site"]);
    assert.deepEqual(intakeDraftMissing({ ...PARTIAL, dateOfBirth: "1990-01-01", siteId: "s" }), []);
    assert.equal(intakeDraftTitle({ fields: emptyIntakeDraftFields() }), "Unnamed intake");
  });

  it("maps the hosted RPC row", () => {
    const d = mapIntakeDraft({
      id: "d1", agency_id: "a", site_id: null, site_name: "", status: "draft", version: 3,
      fields: { fullName: " X ", extra: "dropped" }, started_by: "u", started_by_name: "Starter",
      started_at: "2026-12-17T10:00:00Z", updated_by: "u", updated_by_name: "Starter", updated_at: "2026-12-17T10:00:00Z",
    });
    assert.equal(d.fields.fullName, "X");
    assert.equal((d.fields as unknown as Record<string, unknown>).extra, undefined);
    assert.equal(d.version, 3);
    assert.equal(d.startedByName, "Starter");
  });
});

describe("D62: a draft is not a live Individual (local API)", () => {
  it("does not appear in the roster, site counts, scores or obligations", async () => {
    const w = world();
    await w.asRole("program_manager");
    const before = await liveSnapshot(w);
    const draft = await w.api.saveIntakeDraft({
      fields: { ...PARTIAL, dateOfBirth: "1990-04-02", siteId: w.site.id },
    });
    assert.ok(draft.id);
    assert.equal(await liveSnapshot(w), before, "nothing a live surface reads changed");
    assert.ok(!w.s.db.individuals.some((p) => p.fullName === PARTIAL.fullName));
    assert.equal(w.s.db.intakeDrafts!.length, 1);
  });

  it("resume restores what was entered; saving changes updates the same draft", async () => {
    const w = world();
    const pm = await w.asRole("program_manager");
    const first = await w.api.saveIntakeDraft({ fields: { ...PARTIAL, goesBy: "Test" } });
    const [listed] = await w.api.listIntakeDrafts();
    assert.equal(listed!.id, first.id);
    assert.deepEqual(listed!.fields, { ...PARTIAL, goesBy: "Test" }, "resume gets back exactly what was entered");
    assert.equal(listed!.startedBy, pm.userId);
    assert.ok(listed!.startedByName, "who started it");
    assert.ok(listed!.startedAt, "when");

    await w.asRole("house_manager");
    const updated = await w.api.saveIntakeDraft({
      id: first.id,
      expectedVersion: listed!.version,
      fields: { ...listed!.fields, dmhId: "DMH-0" },
    });
    assert.equal(updated.id, first.id);
    assert.equal(updated.version, first.version + 1);
    assert.equal(updated.fields.dmhId, "DMH-0");
    assert.equal(w.s.db.intakeDrafts!.length, 1, "no second row");
    assert.equal(updated.startedBy, pm.userId, "the starter is kept");
  });

  it("rejects stale draft saves and stale activations instead of overwriting newer edits", async () => {
    const w = world();
    const house = await w.emptyHouse();
    await w.asRole("program_manager");
    const v1 = await w.api.saveIntakeDraft({ fields: { ...PARTIAL, siteId: house } });
    assert.equal(v1.version, 1);

    // Another staff member saves a newer revision.
    await w.asRole("administrator");
    const v2 = await w.api.saveIntakeDraft({
      id: v1.id,
      expectedVersion: v1.version,
      fields: { ...v1.fields, goesBy: "Newer Name", dmhId: "DMH-99" },
    });
    assert.equal(v2.version, 2);

    // A stale save using v1 is rejected and preserves v2's fields.
    await w.asRole("program_manager");
    await assert.rejects(
      w.api.saveIntakeDraft({
        id: v1.id,
        expectedVersion: v1.version,
        fields: { ...v1.fields, goesBy: "Stale Name" },
      }),
      /updated by someone else/,
    );
    const [afterStaleSave] = await w.api.listIntakeDrafts();
    assert.equal(afterStaleSave!.version, 2);
    assert.equal(afterStaleSave!.fields.goesBy, "Newer Name");
    assert.equal(afterStaleSave!.fields.dmhId, "DMH-99");

    // A stale activation using v1 is rejected, creates no Individual, and keeps the draft intact.
    const countBefore = w.s.db.individuals.length;
    await assert.rejects(
      w.api.createIndividual({
        fullName: PARTIAL.fullName,
        dateOfBirth: "1990-04-02",
        siteId: house,
        intakeDraftId: v1.id,
        intakeDraftVersion: v1.version,
      }),
      /updated by someone else/,
    );
    assert.equal(w.s.db.individuals.length, countBefore);
    const [stillOpen] = await w.api.listIntakeDrafts();
    assert.equal(stillOpen!.version, 2);
    assert.equal(stillOpen!.fields.goesBy, "Newer Name");

    // Activating with the current version succeeds.
    await w.api.createIndividual({
      fullName: PARTIAL.fullName,
      dateOfBirth: "1990-04-02",
      siteId: house,
      intakeDraftId: v2.id,
      intakeDraftVersion: v2.version,
    });
    assert.equal(w.s.db.individuals.length, countBefore + 1);
  });

  it("discard removes the draft and its details", async () => {
    const w = world();
    await w.asRole("nurse");
    const draft = await w.api.saveIntakeDraft({ fields: { ...PARTIAL } });
    await w.api.discardIntakeDraft(draft.id);
    assert.deepEqual(await w.api.listIntakeDrafts(), []);
    assert.equal(w.s.db.intakeDrafts!.length, 0);
    assert.ok(!JSON.stringify(w.s.db.intakeDrafts).includes(PARTIAL.fullName));
    await assert.rejects(w.api.discardIntakeDraft(draft.id), /not found/);
  });

  it("activation creates exactly one live Individual, once", async () => {
    const w = world();
    const house = await w.emptyHouse();
    await w.asRole("program_manager");
    const draft = await w.api.saveIntakeDraft({ fields: { ...PARTIAL, siteId: house } });
    const countBefore = w.s.db.individuals.length;
    const created = await w.api.createIndividual({
      fullName: PARTIAL.fullName,
      dateOfBirth: "1990-04-02",
      siteId: house,
      intakeDraftId: draft.id,
      intakeDraftVersion: draft.version,
    });
    assert.equal(w.s.db.individuals.length, countBefore + 1);
    assert.equal(w.s.db.individuals.filter((p) => p.fullName === PARTIAL.fullName).length, 1);
    const row = w.s.db.intakeDrafts!.find((d) => d.id === draft.id)!;
    assert.equal(row.status, "activated");
    assert.equal(row.activatedIndividualId, created.id);
    assert.deepEqual(row.fields, emptyIntakeDraftFields(), "details live on the Individual now, not the draft");
    assert.deepEqual(await w.api.listIntakeDrafts(), [], "an activated draft leaves the drafts list");

    await assert.rejects(
      w.api.createIndividual({
        fullName: "Another Test Person",
        dateOfBirth: "1991-01-01",
        siteId: house,
        intakeDraftId: draft.id,
        intakeDraftVersion: draft.version,
      }),
      /already activated/,
    );
    assert.equal(w.s.db.individuals.length, countBefore + 1, "the second attempt created nothing");
    await assert.rejects(
      w.api.saveIntakeDraft({ id: draft.id, expectedVersion: draft.version, fields: { ...PARTIAL } }),
      /not found/,
      "an activated draft cannot be edited back into the queue",
    );
  });

  it("refuses activating a draft scoped to another site", async () => {
    const w = world();
    const otherHouse = await w.emptyHouse();
    await w.asRole("program_manager");
    const otherDraft = await w.api.saveIntakeDraft({
      fields: { ...PARTIAL, siteId: otherHouse },
    });

    // A house manager scoped to their own site cannot consume another site's draft.
    const hm = await w.asRole("house_manager");
    const hmSiteId = hm.siteId!;
    const countBefore = w.s.db.individuals.length;
    await assert.rejects(
      w.api.createIndividual({
        fullName: PARTIAL.fullName,
        dateOfBirth: "1990-04-02",
        siteId: hmSiteId,
        intakeDraftId: otherDraft.id,
        intakeDraftVersion: otherDraft.version,
      }),
      /not found/,
    );
    assert.equal(w.s.db.individuals.length, countBefore);
    const row = w.s.db.intakeDrafts!.find((d) => d.id === otherDraft.id)!;
    assert.equal(row.status, "draft", "the other site's draft is untouched");
    assert.equal(row.fields.fullName, PARTIAL.fullName, "the other site's draft details are not scrubbed");

    // Even with an active house assignment at the other site (making the draft readable),
    // a house manager still cannot activate that house's draft into their own site.
    w.s.db.assignments.push({
      id: "assign-hm-other-house",
      agencyId: w.agencyId,
      userId: hm.userId,
      individualId: null,
      siteId: otherHouse,
      startsOn: centralTodayIso(),
      endsOn: null,
    });
    const visibleDrafts = await w.api.listIntakeDrafts();
    assert.ok(visibleDrafts.some((d) => d.id === otherDraft.id), "assigned house's draft is readable");
    await assert.rejects(
      w.api.createIndividual({
        fullName: PARTIAL.fullName,
        dateOfBirth: "1990-04-02",
        siteId: hmSiteId,
        intakeDraftId: otherDraft.id,
        intakeDraftVersion: otherDraft.version,
      }),
      /own site/,
    );
    assert.equal(w.s.db.individuals.length, countBefore);
    assert.equal(row.status, "draft", "the assigned house's draft is still untouched");
    assert.equal(row.fields.fullName, PARTIAL.fullName, "the assigned house's draft details are still not scrubbed");
  });
});

describe("D62: ungranted seats are refused by the data layer", () => {
  it("a DSP cannot save, list, discard or activate", async () => {
    const w = world();
    await w.asRole("program_manager");
    const draft = await w.api.saveIntakeDraft({ fields: { ...PARTIAL } });
    await w.asRole("dsp");
    const count = w.s.db.individuals.length;
    await assert.rejects(w.api.saveIntakeDraft({ fields: { ...PARTIAL } }), /permission to save intake drafts/);
    await assert.rejects(w.api.listIntakeDrafts(), /permission to see intake drafts/);
    await assert.rejects(w.api.discardIntakeDraft(draft.id), /permission to discard/);
    await assert.rejects(
      w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: w.site.id, intakeDraftId: draft.id }),
      /permission to activate/,
    );
    assert.equal(w.s.db.individuals.length, count);
    assert.equal(w.s.db.intakeDrafts!.length, 1, "the draft is untouched");
  });

  it("a per-person grant opens saving; a revoke closes it", async () => {
    const w = world();
    const dsp = w.member("dsp");
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(dsp.userId, "intake.save_draft", true);
    await w.as(dsp.userId);
    const draft = await w.api.saveIntakeDraft({ fields: { ...PARTIAL } });
    assert.ok(draft.id, "granted DSP saves a draft");
    await assert.rejects(
      w.api.createIndividual({ fullName: PARTIAL.fullName, dateOfBirth: "1990-01-01", siteId: w.site.id, intakeDraftId: draft.id }),
      /permission to activate/, "saving does not imply activating",
    );
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(dsp.userId, "intake.save_draft", false);
    await w.as(dsp.userId);
    await assert.rejects(w.api.saveIntakeDraft({ fields: { ...PARTIAL } }), /permission to save intake drafts/);
  });

  it("an agency that switched activation off for a role is obeyed", async () => {
    const w = world();
    const role = w.s.db.agencyRoles.find((r) => r.agencyId === w.agencyId && r.key === "nurse")!;
    role.permissions = { ...role.permissions, "intake.activate": false };
    await w.asRole("nurse");
    await assert.rejects(
      w.api.createIndividual({ fullName: "Test Person", dateOfBirth: "1990-01-01", siteId: w.site.id }),
      /permission to activate/,
    );
  });
});

describe("D62: Activity log", () => {
  it("logs create, save, discard and activation with the actor, never the details", async () => {
    const w = world();
    const house = await w.emptyHouse();
    const pm = await w.asRole("program_manager");
    const a = await w.api.saveIntakeDraft({ fields: { ...PARTIAL } });
    const a2 = await w.api.saveIntakeDraft({ id: a.id, expectedVersion: a.version, fields: { ...PARTIAL, goesBy: "Test" } });
    const b = await w.api.saveIntakeDraft({ fields: { ...PARTIAL, fullName: "Second Test Person" } });
    await w.api.discardIntakeDraft(b.id);
    const created = await w.api.createIndividual({
      fullName: PARTIAL.fullName,
      dateOfBirth: "1990-04-02",
      siteId: house,
      intakeDraftId: a2.id,
      intakeDraftVersion: a2.version,
    });
    const rows = w.s.db.audit.filter((r) => (INTAKE_DRAFT_ACTIONS as readonly string[]).includes(r.action));
    assert.deepEqual(rows.map((r) => r.action).reverse(), [
      "intake_draft.created", "intake_draft.updated", "intake_draft.created",
      "intake_draft.discarded", "intake_draft.activated",
    ]);
    for (const row of rows) {
      assert.equal(row.actorId, pm.userId);
      assert.ok(row.detail.startsWith(pm.fullName), row.detail);
      assert.ok(!row.detail.includes("Test Intake Person") && !row.detail.includes("Second Test Person"));
    }
    const activated = rows.find((r) => r.action === "intake_draft.activated")!;
    assert.equal(activated.targetId, created.id);
    assert.equal((activated.metadata as Record<string, unknown>).intake_draft_id, a.id);
  });
});

describe("D62: hosted enforcement (20261218180000)", () => {
  it("keeps drafts out of every live surface by construction", () => {
    assert.match(migration, /create table if not exists public\.intake_drafts/);
    assert.match(migration, /alter table public\.intake_drafts enable row level security;/);
    assert.match(migration, /revoke all on table public\.intake_drafts from anon, authenticated;/);
    assert.doesNotMatch(migration, /create policy [a-z_]+ on public\.intake_drafts/, "no client policy at all");
  });

  it("gates every RPC on the capability and logs with the actor", () => {
    for (const fn of ["save_intake_draft", "discard_intake_draft"]) {
      const body = migration.slice(migration.indexOf(`function public.${fn}`));
      assert.match(body.slice(0, 1500), /private\.can_save_intake_draft\(v_agency_id\)/);
    }
    for (const action of INTAKE_DRAFT_ACTIONS) {
      assert.match(migration, new RegExp(`'${action.replace(".", "\\.")}'`));
    }
    assert.match(migration, /insert into public\.audit_events \(agency_id, actor_id,/);
  });

  it("activation is one-to-one, locked, site-scoped, version-checked, permission-checked and restrictive", () => {
    assert.match(migration, /create unique index if not exists individuals_intake_draft_id_key/);
    assert.match(migration, /for update;\s+if v_draft\.id is null/);
    assert.match(migration, /and v_draft\.site_id is not null\s+and not private\.can_read_site\(new\.agency_id, v_draft\.site_id\)/);
    assert.match(migration, /m\.role_key = 'house_manager'[\s\S]*?v_draft\.site_id is not null and m\.site_id <> v_draft\.site_id/);
    assert.match(migration, /if v_draft\.status <> 'draft' then\s+raise exception 'That intake draft was already activated\.'/);
    assert.match(migration, /v_row\.version <> p_expected_version/);
    assert.match(migration, /v_draft\.version <> new\.intake_draft_version/);
    assert.match(migration, /create policy individuals_insert_intake_activate on public\.individuals\s+as restrictive for insert to authenticated/);
    assert.match(migration, /before insert or update of intake_draft_id on public\.individuals/);
  });
});
