/**
 * T11 — a signed in-home checklist on an Individual's chart must reach the
 * staff member's training profile.
 *
 * The chart's "Assigned staff" card checks off and signs training_checklists
 * rows (one per staff member per Individual). The profile used to read ONLY
 * the training-engine tables (training_requirements / _signoffs /
 * _countersignatures / _sessions), so a checklist signed on the chart —
 * "Signed · 4/4 · both signatures" there — read 0 hours, no completions,
 * "No signatures yet", and no site sheet at all on the profile.
 *
 * The profile now READS those same chart rows (no copy, no sync). These pins
 * cover: the local flow end to end (check off → staff sign → HM countersign →
 * profile + sheet), the hosted read path, the sheet panel render, that the
 * in-ratio gate is NOT loosened by a chart signature, and the honest empty
 * case (no training → zeros and no sheet).
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/chartChecklistProfile.test.tsx
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import { DataContext, type DataContextValue } from "./DataProvider";
import { centralTodayIso } from "./menuRecords";
import {
  buildSheetSnapshot,
  buildTrainingProfile,
  sheetItemProgress,
  summarizeSheets,
} from "../features/training/inHomeSheet";
import InHomeSheetPanel from "../features/training/InHomeSheetPanel";
import ChartChecklistList from "../features/training/ChartChecklistList";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

const TODAY = centralTodayIso();

/* ------------------------------------------------------------------ */
/* Local API: the chart signing flow → the profile                     */
/* ------------------------------------------------------------------ */

async function localFixture() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  // Loading the workspace gives every rostered staff member their chart
  // checklist (the same path the chart's "Assigned staff" card reads).
  const workspace = await api.loadWorkspace(admin);
  const hm = workspace.staff.find((p) => p.username === DEMO_HM_USERNAME);
  assert.ok(hm, "the fictional house manager");
  // A staff member with a chart checklist but no training-engine records —
  // the live shape of the bug (chart signed, engine empty).
  let staffer: (typeof workspace.staff)[number] | undefined;
  for (const person of workspace.staff) {
    if (!person.username || person.id === hm.id || person.id === admin.userId) continue;
    // An unsigned chart checklist, so the test drives the signing itself.
    const mine = store.db.trainingChecklists.filter(
      (row) => row.staffUserId === person.id && !row.staffSignedAt && row.items.length > 0,
    );
    if (mine.length === 0) continue;
    const profile = await api.getStaffTrainingProfile(person.id);
    if (profile.requirements.length === 0 && profile.countersignatures.length === 0) {
      staffer = person;
      break;
    }
  }
  assert.ok(staffer, "a fictional staff member with a chart checklist and no engine training");
  const checklist = store.db.trainingChecklists.find(
    (row) => row.staffUserId === staffer!.id && !row.staffSignedAt && row.items.length > 0,
  )!;
  const individual = store.db.individuals.find((row) => row.id === checklist.individualId)!;
  return { store, api, hm, staffer, checklist, individual };
}

test("local: a checklist checked off and signed on the chart shows on the staff profile and opens the site sheet", async () => {
  const { store, api, hm, staffer, checklist, individual } = await localFixture();
  assert.ok(checklist.items.length > 0, "the chart checklist has items");

  // Before: the chart checklist is there but untouched.
  let profile = await api.getStaffTrainingProfile(staffer.id);
  const before = profile.chartChecklists!.find((row) => row.id === checklist.id)!;
  assert.ok(before, "the profile reads the chart's own checklist row");
  assert.equal(
    before.lines.filter((line) => line.initialedAt).length,
    checklist.items.filter((line) => line.initialedAt).length,
    "check-offs read exactly as the chart holds them",
  );
  assert.equal(before.staffSignedAt, null);

  // The staff member checks off every item on the chart and signs.
  const staffSession = await api.signIn(login(staffer.username!));
  for (const line of checklist.items) {
    if (!line.initialedAt) await api.initialTrainingLine(checklist.id, line.id);
  }
  await api.signTrainingChecklist(checklist.id, "staff", staffSession.fullName);
  // The House Manager countersigns on the chart.
  const hmSession = await api.signIn(login(DEMO_HM_USERNAME));
  await api.signTrainingChecklist(checklist.id, "hm", hmSession.fullName);

  // After: the profile (as the HM opens it) reflects the chart record.
  profile = await api.getStaffTrainingProfile(staffer.id);
  const chart = profile.chartChecklists!.find((row) => row.id === checklist.id)!;
  assert.equal(chart.lines.length, checklist.items.length);
  assert.equal(
    chart.lines.filter((line) => line.initialedAt).length,
    checklist.items.length,
    "every chart item reads as checked off",
  );
  assert.equal(chart.staffSignatureName, staffSession.fullName);
  assert.ok(chart.staffSignedAt, "staff signature reaches the profile");
  assert.equal(chart.hmSignatureName, hmSession.fullName);
  assert.ok(chart.hmSignedAt, "House Manager countersignature reaches the profile");
  assert.equal(chart.individualId, individual.id);
  assert.equal(chart.siteId, individual.siteId);
  assert.ok(profile.individualNames.some((row) => row.id === individual.id));
  const siteName = store.db.sites.find((site) => site.id === individual.siteId)?.name;
  assert.ok(siteName && profile.siteNames.includes(siteName), "the home is named on the profile");

  // The per-site sheet panel now exists for that home, with the real items.
  const sheets = summarizeSheets(profile, () => siteName!, TODAY);
  const sheet = sheets.find((row) => row.siteId === individual.siteId);
  assert.ok(sheet, "a sheet renders for the chart checklist's home");
  assert.equal(sheet.chartChecklists.length >= 1, true);
  const items = sheetItemProgress(sheet);
  assert.ok(items.total >= checklist.items.length);
  assert.ok(items.done >= checklist.items.length, "the sheet's Items count the chart check-offs");
  assert.equal(sheet.status, "in_progress", "training has happened — not 'Not started'");
  assert.ok(sheet.firstTrainingDate, "Trained dates come from the chart check-offs");

  // Hours come from logged sessions; the sheet is now reachable, so the HM
  // can log them against this home and they reflect on profile + sheet.
  await api.recordTrainingSession({
    userId: staffer.id,
    siteId: individual.siteId,
    sessionDate: TODAY,
    hours: 6,
    hoursWithHm: 3,
    trainerUserId: hm.id,
    sessionType: "hands-on",
  });
  profile = await api.getStaffTrainingProfile(staffer.id);
  assert.equal(profile.hoursTotal, 6);
  assert.equal(profile.hoursWithHm, 3);
  const withHours = summarizeSheets(profile, () => siteName!, TODAY).find(
    (row) => row.siteId === individual.siteId,
  )!;
  assert.equal(withHours.hoursTotal, 6);
  assert.equal(withHours.hoursWithHm, 3);

  // The C5 gate is NOT loosened: a chart signature with no engine sheet and
  // under 20 hours never clears in-ratio work.
  assert.equal(profile.clearedForInRatio, false);
  assert.ok(
    profile.gateReasons.includes("No training assigned yet") &&
      profile.gateReasons.includes("Chart checklists alone do not clear in-ratio work"),
    profile.gateReasons.join(" | "),
  );
  assert.equal(profile.counts.required, 0, "engine line counts are unchanged by chart items");
});

test("local: a staff member with genuinely no training reads zeros and gets no sheet", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.loadWorkspace(admin);
  // Strip one staffer's chart checklists so they truly have nothing on file.
  const someone = store.db.trainingChecklists[0]?.staffUserId;
  assert.ok(someone);
  store.db.trainingChecklists = store.db.trainingChecklists.filter((row) => row.staffUserId !== someone);
  const profile = await api.getStaffTrainingProfile(someone);
  if (profile.requirements.length > 0 || (profile.sessions ?? []).length > 0) {
    // The seed gave this person engine training; the honest-empty pin below
    // covers the pure builder instead.
    return;
  }
  assert.deepEqual(profile.chartChecklists, []);
  assert.equal(profile.hoursTotal, 0);
  assert.equal(profile.hoursWithHm, 0);
  assert.equal(profile.counts.complete, 0);
  assert.deepEqual(summarizeSheets(profile, () => "Home", TODAY), []);
  assert.ok(profile.gateReasons.includes("No training assigned yet"));
});

test("builder: an empty profile stays honest — zeros, no sheet, no chart rows", () => {
  const profile = buildTrainingProfile({
    userId: "u-new",
    fullName: "New Hire",
    requirements: [],
    countersignatures: [],
    siteNameById: new Map(),
    individualNames: [],
  });
  assert.deepEqual(profile.chartChecklists, []);
  assert.equal(profile.hoursTotal, 0);
  assert.equal(profile.hoursWithHm, 0);
  assert.equal(profile.clearedForInRatio, false);
  assert.deepEqual(profile.gateReasons[0], "No training assigned yet");
  assert.deepEqual(summarizeSheets(profile, () => "Home", TODAY), []);
});

/* ------------------------------------------------------------------ */
/* Hosted API: the profile reads training_checklists                   */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;
const AGENCY = "agency-1";

class StubQuery implements PromiseLike<{ data: unknown; error: null }> {
  private readonly filters: { column: string; values: unknown[] }[] = [];
  constructor(
    private readonly table: string,
    private readonly tables: Record<string, Row[]>,
    private readonly reads: string[],
  ) {
    reads.push(table);
  }
  select() {
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push({ column, values: [value] });
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push({ column, values });
    return this;
  }
  order() {
    return this;
  }
  private resolve(): Row[] {
    return (this.tables[this.table] ?? []).filter((row) =>
      this.filters.every((filter) => filter.values.includes(row[filter.column])),
    );
  }
  async maybeSingle() {
    return { data: this.resolve()[0] ?? null, error: null as null };
  }
  then<T1 = { data: unknown; error: null }, T2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): Promise<T1 | T2> {
    return Promise.resolve({ data: this.resolve() as unknown, error: null as null }).then(
      onfulfilled,
      onrejected,
    );
  }
}

function hostedApi(tables: Record<string, Row[]>, reads: string[] = []) {
  const client = {
    from: (table: string) => new StubQuery(table, tables, reads),
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () =>
    ({
      userId: "user-hm",
      fullName: "Fictional House Manager",
      roleKey: "house_manager",
      agencyId: AGENCY,
      agencyName: "Fictional Agency",
      siteId: "site-a",
      permissions: { "hr.view_staff": true },
      platformAdmin: false,
    }) as unknown as SessionUser;
  return api;
}

const SIGNED_CHART_ROW: Row = {
  id: "chk-1",
  agency_id: AGENCY,
  individual_id: "ind-1",
  staff_user_id: "user-staff",
  staff_name: "Fictional Staff",
  document_version_id: null,
  items: [
    { id: "l1", title: "Medication administration / MAR location", initialedAt: "2026-12-07T15:00:00.000Z" },
    { id: "l2", title: "Diet, texture, and choking response", initialedAt: "2026-12-07T15:01:00.000Z" },
    { id: "l3", title: "Emergency contacts and 911", initialedAt: "2026-12-07T15:02:00.000Z" },
    { id: "l4", title: "Adaptive equipment in the home", initialedAt: "2026-12-07T15:03:00.000Z" },
  ],
  staff_signed_at: "2026-12-07T15:05:00.000Z",
  staff_signature_name: "Fictional Staff",
  hm_signed_at: "2026-12-07T16:00:00.000Z",
  hm_signature_name: "Fictional House Manager",
};

test("hosted: a chart checklist signed 4/4 with both signatures reaches the profile and its sheet", async () => {
  const reads: string[] = [];
  const api = hostedApi(
    {
      profiles: [{ id: "user-staff", full_name: "Fictional Staff" }],
      sites: [{ id: "site-a", name: "Fictional House" }],
      individuals: [{ id: "ind-1", full_name: "Fictional Individual", site_id: "site-a" }],
      training_checklists: [
        SIGNED_CHART_ROW,
        // Another staff member's and another agency's rows never leak in.
        { ...SIGNED_CHART_ROW, id: "chk-2", staff_user_id: "user-other" },
        { ...SIGNED_CHART_ROW, id: "chk-3", agency_id: "agency-2" },
      ],
    },
    reads,
  );
  const profile = await api.getStaffTrainingProfile("user-staff");
  assert.ok(reads.includes("training_checklists"), "the profile reads the chart's table");
  assert.equal(profile.chartChecklists?.length, 1);
  const chart = profile.chartChecklists![0];
  assert.equal(chart.id, "chk-1");
  assert.equal(chart.lines.filter((line) => line.initialedAt).length, 4);
  assert.equal(chart.staffSignatureName, "Fictional Staff");
  assert.equal(chart.hmSignatureName, "Fictional House Manager");
  assert.equal(chart.siteId, "site-a");
  assert.deepEqual(profile.siteNames, ["Fictional House"]);
  assert.deepEqual(profile.individualNames, [{ id: "ind-1", fullName: "Fictional Individual" }]);
  // Gate unchanged: no engine sheet, no hours → not cleared.
  assert.equal(profile.clearedForInRatio, false);
  assert.equal(profile.hoursTotal, 0);

  const [sheet] = summarizeSheets(profile, () => "Fictional House", TODAY);
  assert.ok(sheet, "the site sheet panel has data to render");
  assert.equal(sheet.siteId, "site-a");
  assert.deepEqual(sheetItemProgress(sheet), { done: 4, total: 4, percent: 100 });
  assert.equal(sheet.firstTrainingDate, "2026-12-07");
  // Engine-sheet signatures stay engine-only: the HM can still log sessions
  // (the sheet is not "approved"/locked by a chart signature).
  assert.equal(sheet.hmSignedAt, null);
  assert.notEqual(sheet.status, "approved");

  // The frozen record (when the engine sheet is approved) carries the chart
  // checklists as evidence; sheets without any keep their old shape.
  const snapshot = buildSheetSnapshot({
    sheet,
    agencyName: "Fictional Agency",
    templateVersion: 0,
    acknowledgmentText: "x".repeat(30),
  });
  assert.equal(snapshot.chartChecklists?.[0]?.id, "chk-1");
});

test("hosted: medication clearance never pays for the chart read (gate stays engine-only)", async () => {
  const reads: string[] = [];
  const api = hostedApi(
    {
      profiles: [{ id: "user-hm", full_name: "Fictional House Manager" }],
      training_checklists: [{ ...SIGNED_CHART_ROW, staff_user_id: "user-hm" }],
    },
    reads,
  );
  const gate = (
    api as unknown as { assertMedAdministrationCleared: (s: SessionUser) => Promise<void> }
  ).assertMedAdministrationCleared.bind(api);
  // house_manager may or may not require med clearance; either way the
  // chart table is not consulted for the decision.
  await gate({ userId: "user-hm", roleKey: "dsp", agencyId: AGENCY } as unknown as SessionUser).catch(
    () => undefined,
  );
  assert.equal(reads.includes("training_checklists"), false);
});

/* ------------------------------------------------------------------ */
/* Render: the sheet panel and the signatures list                     */
/* ------------------------------------------------------------------ */

test("render: the site sheet panel shows the chart items, both signatures and the review frame", async () => {
  const api = hostedApi({
    profiles: [{ id: "user-staff", full_name: "Fictional Staff" }],
    sites: [{ id: "site-a", name: "Fictional House" }],
    individuals: [{ id: "ind-1", full_name: "Fictional Individual", site_id: "site-a" }],
    training_checklists: [SIGNED_CHART_ROW],
  });
  const profile = await api.getStaffTrainingProfile("user-staff");
  const [sheet] = summarizeSheets(profile, () => "Fictional House", TODAY);
  const context = {
    api: { getTrainingTemplate: async () => null },
    session: null,
    workspace: null,
  } as unknown as DataContextValue;
  const html = renderToStaticMarkup(
    <DataContext.Provider value={context}>
      <InHomeSheetPanel
        profile={profile}
        sheet={sheet}
        isOwner={false}
        isReviewer
        canLogSessions
        busy={false}
        hoursVerified={false}
        onHoursVerified={() => undefined}
        run={() => undefined}
      />
    </DataContext.Provider>,
  );
  assert.ok(html.includes("In-home training · Fictional House"), "the sheet panel renders");
  const text = html.replace(/<!-- -->/g, "");
  assert.ok(/<dt>Items<\/dt>\s*<dd>\s*4 \/ 4\s*<\/dd>/.test(text), "Items 4 / 4");
  assert.ok(html.includes("Fictional Individual"));
  assert.ok(html.includes("Signed · both signatures"), "status icon + text for the chart checklist");
  assert.ok(html.includes("Fictional House Manager"), "the countersigner is named");
  assert.ok(html.includes("Log session"), "the HM can log (verify) hours on this sheet");
});

test("render: no chart checklists renders nothing (no fabricated rows)", () => {
  assert.equal(renderToStaticMarkup(<ChartChecklistList checklists={[]} />), "");
});
