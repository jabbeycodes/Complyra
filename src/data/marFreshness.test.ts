import { mock, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { createEvergreenSeed } from "./seed";
import {
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { canSeeMeds, todayIso } from "./chart";
import { centralTodayIso } from "./menuRecords";
import { alreadyMarkedDoseMessage } from "./dueItems";
import { settleClearedDoseRows } from "./operatingReminders";
import type { NotificationRow } from "../features/notifications/notify";

/**
 * Wave 7M — MAR cross-session truth (simulation batches 66–70).
 *
 * Root causes pinned here:
 *  1. The desktop MAR card read marks by the UTC calendar day while the
 *     phone MAR writes and reads by the agency (Central) day — every
 *     evening from 7 p.m. Central the desktop chart showed "Not marked"
 *     for doses the phone had recorded. Both surfaces now key on the
 *     Central day (centralTodayIso), and getMedDoseMarks reads the store
 *     fresh on every call.
 *  2. A second mark attempt on an already-marked dose silently
 *     overwrote the original giver/time for anyone allowed to correct.
 *     A plain attempt now refuses with "Already given by …"; only a
 *     deliberate correction (baseMarkedAt = the mark the caller saw)
 *     proceeds, under the unchanged canCorrectDoseMark rules. The
 *     correction compare-and-set is atomic at the database boundary
 *     (correct_med_dose_mark RPC, migration 20261031280000): two
 *     correctors racing on the same base cannot both write — the loser
 *     gets DOSE_MARK_CONFLICT, mapped to the same named refusal. In
 *     LocalApi the check-and-write is one synchronous stretch of a
 *     single process, so the same semantics hold without an RPC.
 *  3. The bell's "Unmarked medication" rows never retired. Today's
 *     row now reads as read for every viewer once a sweep verifies the
 *     site has no overdue unmarked dose left.
 */

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

function store() {
  return new MemoryStore(structuredClone(createEvergreenSeed()));
}

/** HM reassigned to Ellis Hart's home (Cedar), per the medCluster idiom. */
async function hmOnEllis(api: LocalApi, st: MemoryStore) {
  const hm = st.db.profiles.find((p) => p.username === DEMO_HM_USERNAME)!;
  st.db.memberships.find((m) => m.userId === hm.id)!.siteId =
    st.db.individuals.find((p) => p.fullName.includes("Ellis"))!.siteId;
  const session = await api.signIn(login(DEMO_HM_USERNAME));
  const workspace = await api.loadWorkspace(session);
  const ellis = workspace.individuals.find((p) => p.name.includes("Ellis"))!;
  return { session, workspace, ellis };
}

function centralYesterdayIso(): string {
  const today = centralTodayIso();
  const [y, m, d] = today.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d));
  prev.setUTCDate(prev.getUTCDate() - 1);
  return prev.toISOString().slice(0, 10);
}

function centralNowMinutes(): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return (read("hour") % 24) * 60 + read("minute");
}

// ─── Pure pins ─────────────────────────────────────────────────────────────

test("the MAR day split: 10:40 p.m. Central is already tomorrow in UTC", () => {
  // Avery's mark: 2026-10-31 22:40 CDT = 2026-11-01T03:40:43Z.
  const instant = new Date("2026-11-01T03:40:43.000Z");
  assert.equal(instant.toISOString().slice(0, 10), "2026-11-01", "the UTC date has rolled over");
  // PR #252: the shared todayIso() is the agency day, like centralTodayIso().
  assert.equal(todayIso(instant), "2026-10-31", "todayIso is the Central day");
  assert.equal(centralTodayIso(instant), "2026-10-31", "the agency day both surfaces now use");
});

test("alreadyMarkedDoseMessage names status, giver, and agency-clock time", () => {
  assert.equal(
    alreadyMarkedDoseMessage({
      status: "given",
      markedByName: "Avery Cole",
      markedAt: "2026-11-01T03:40:43.000Z",
    }),
    "Already given by Avery Cole · 10:40 p.m.",
  );
  assert.equal(
    alreadyMarkedDoseMessage({
      status: "on_hold",
      markedByName: "Avery Cole",
      markedAt: "2026-11-01T03:40:43.000Z",
    }),
    "Already on hold by Avery Cole · 10:40 p.m.",
  );
});

test("settleClearedDoseRows reads today's rows of a verified-clear home, and never drops a row", () => {
  const clear = new Set(["site-cedar"]);
  const now = new Date("2027-01-02T13:21:00.000Z"); // 07:21 Central
  const stored = (id: string, type: string, entityId: string | null, createdAt: string, readAt: string | null = null) =>
    ({ id, type, entity_id: entityId, created_at: createdAt, read_at: readAt }) as unknown as NotificationRow;
  const rows = [
    stored("today", "med.unrecorded", "site-cedar", "2027-01-02T12:00:00.000Z"),
    // 23:30 Central on Jan 1, though already Jan 2 in UTC.
    stored("yesterday", "med.unrecorded", "site-cedar", "2027-01-02T05:30:00.000Z"),
    stored("history", "med.unrecorded", "site-cedar", "2027-01-02T12:00:00.000Z", "2027-01-02T12:30:00.000Z"),
    stored("other-home", "med.unrecorded", "site-willow", "2027-01-02T12:00:00.000Z"),
    stored("no-home", "med.unrecorded", null, "2027-01-02T12:00:00.000Z"),
    stored("other-type", "documentation.missing_note", "site-cedar", "2027-01-02T12:00:00.000Z"),
  ];
  const settled = settleClearedDoseRows(rows, clear, now);
  assert.deepEqual(settled.map((row) => row.id), rows.map((row) => row.id), "every row stays listed");
  assert.deepEqual(
    settled.filter((row) => !row.read_at).map((row) => row.id),
    ["yesterday", "other-home", "no-home", "other-type"],
    "only today's row is answered by today's doses",
  );
  assert.equal(settled[2].read_at, "2027-01-02T12:30:00.000Z", "a real read time is kept");
});

test("the desktop MAR gate is med visibility: DSPs see it, HR does not", () => {
  // IndividualChart renders MarCard under canSeeMeds (Wave 7M): the DSP
  // who administers the doses can check them on desktop too; MarCard's
  // own canMark decides who may press buttons (auditor read-only).
  assert.equal(canSeeMeds("dsp"), true);
  assert.equal(canSeeMeds("house_manager"), true);
  assert.equal(canSeeMeds("auditor"), true);
  assert.equal(canSeeMeds("hr"), false);
});

// ─── (a) Cross-session visibility at the data layer ────────────────────────

test("a mark written by another session is visible on the chart-open read", async () => {
  const st = store();
  const api = new LocalApi(st);
  const { ellis } = await hmOnEllis(api, st);
  const medId = `${ellis.id}-med-keppra`;
  const today = centralTodayIso();

  // The HM's chart-open read before anyone marks: the dose is unmarked.
  const before = await api.getMedDoseMarks(ellis.id, today);
  assert.equal(before.some((m) => m.medicationId === medId && m.doseTime === "00:05"), false);

  // Another session (the DSP's phone pass) records the dose.
  const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({
    medicationId: medId,
    doseDate: today,
    doseTime: "00:05",
    status: "given",
    lateReason: "Recorded on the phone pass",
  });

  // The HM's next chart-open read (MarCard mounts -> getMedDoseMarks)
  // shows the mark with the phone giver's name.
  await api.signIn(login(DEMO_HM_USERNAME));
  const after = await api.getMedDoseMarks(ellis.id, today);
  const mark = after.find((m) => m.medicationId === medId && m.doseTime === "00:05")!;
  assert.ok(mark, "the phone mark must be visible to the desktop session");
  assert.equal(mark.status, "given");
  assert.equal(mark.markedByName, dspSession.fullName);
});

// ─── (b) Second-mark refusal + deliberate correction (LocalApi) ────────────

test("a stale second attempt refuses and never overwrites the original mark", async () => {
  const st = store();
  const api = new LocalApi(st);
  const { ellis } = await hmOnEllis(api, st);
  const medId = `${ellis.id}-med-keppra`;
  const day = centralYesterdayIso();

  const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({
    medicationId: medId,
    doseDate: day,
    doseTime: "08:00",
    status: "given",
    lateReason: "Entered from the paper MAR",
  });
  const first = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(first.markedByName, dspSession.fullName);

  // The HM's stale screen says "Not marked": a plain attempt must refuse
  // naming the original giver — and leave the stored mark untouched.
  const hmSession = await api.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(
    () => api.markMedDose({ medicationId: medId, doseDate: day, doseTime: "08:00", status: "missed" }),
    { message: new RegExp(`^Already given by ${dspSession.fullName} · \\d{1,2}:\\d{2} [ap]\\.m\\.$`) },
  );
  // A base from a mark that has since changed is stale too.
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: "08:00",
        status: "missed",
        baseMarkedAt: "2000-01-01T00:00:00.000Z",
        correctionReason: "Corrected after review",
      }),
    { message: /^Already given by / },
  );
  const untouched = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(untouched.status, "given");
  assert.equal(untouched.markedByName, dspSession.fullName);
  assert.equal(untouched.markedAt, first.markedAt);

  // A deliberate correction — the caller passes the exact mark they saw —
  // still works under the existing correction rules.
  await api.markMedDose({
    medicationId: medId,
    doseDate: day,
    doseTime: "08:00",
    status: "missed",
    baseMarkedAt: first.markedAt,
    correctionReason: "Corrected after review",
  });
  const corrected = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(corrected.status, "missed");
  assert.equal(corrected.markedByName, hmSession.fullName);

  // The DSP may not correct the HM's mark even with the right base, and a
  // plain DSP attempt now refuses naming the HM.
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: "08:00",
        status: "given",
        baseMarkedAt: corrected.markedAt,
        correctionReason: "Corrected after review",
      }),
    /correct only MAR entries you recorded/,
  );
  await assert.rejects(
    () => api.markMedDose({ medicationId: medId, doseDate: day, doseTime: "08:00", status: "given" }),
    { message: new RegExp(`^Already marked missed by ${hmSession.fullName} · `) },
  );
});

test("two correctors racing on one base: exactly one wins, the loser is refused", async () => {
  // The reviewer-HOLD scenario (PR #228). LocalApi runs the check and
  // the write in one synchronous stretch of a single process, so the
  // sequential form below is the whole race: both correctors hold the
  // same base; the first correction re-stamps the mark, and the second
  // corrector's base no longer matches anything stored. (The hosted
  // path enforces the same rule atomically inside the
  // correct_med_dose_mark RPC — see supabase/tests/
  // med_dose_mark_cas.sql for the database-level proof, including the
  // med_dose_mark_history chain.)
  const st = store();
  const api = new LocalApi(st);
  const { ellis } = await hmOnEllis(api, st);
  const medId = `${ellis.id}-med-keppra`;
  const day = centralYesterdayIso();

  const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({
    medicationId: medId,
    doseDate: day,
    doseTime: "08:00",
    status: "given",
    lateReason: "Entered from the paper MAR",
  });
  const original = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(original.markedByName, dspSession.fullName);

  // Both correctors loaded the chart before either wrote: same base.
  const hmSession = await api.signIn(login(DEMO_HM_USERNAME));
  const base = original.markedAt;
  // On a fast machine the correction can land in the same millisecond as
  // the original mark, which would make "re-stamped" unobservable. Let the
  // clock move past the base first (the CAS itself is keyed on the value,
  // not on elapsed time).
  while (new Date().toISOString() === base) await new Promise((r) => setTimeout(r, 1));

  // Corrector 1 (the HM) wins.
  await api.markMedDose({
    medicationId: medId,
    doseDate: day,
    doseTime: "08:00",
    status: "missed",
    baseMarkedAt: base,
    correctionReason: "Corrected after review",
  });
  const winning = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(winning.status, "missed");
  assert.equal(winning.markedByName, hmSession.fullName);
  assert.notEqual(winning.markedAt, base, "the winning correction re-stamps the mark");

  // Corrector 2 (the nurse) attempts the same correction from the same
  // stale base: refused, naming the winner — and the stored row stays
  // exactly the winner's.
  const nurseSession = await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: "08:00",
        status: "given",
        baseMarkedAt: base,
        correctionReason: "Corrected after review",
      }),
    { message: new RegExp(`^Already marked missed by ${hmSession.fullName} · `) },
  );
  const after = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(after.status, "missed");
  assert.equal(after.markedByName, hmSession.fullName);
  assert.equal(after.markedAt, winning.markedAt);

  // After reloading (fresh base), the nurse's deliberate correction
  // still lands — losing a race is a refusal, not a lockout.
  await api.markMedDose({
    medicationId: medId,
    doseDate: day,
    doseTime: "08:00",
    status: "given",
    baseMarkedAt: after.markedAt,
    correctionReason: "Corrected after review",
  });
  const final = (await api.getMedDoseMarks(ellis.id, day)).find((m) => m.doseTime === "08:00")!;
  assert.equal(final.status, "given");
  assert.equal(final.markedByName, nurseSession.fullName);
});

// ─── (c) Bell retirement (LocalApi) ────────────────────────────────────────

test("the bell's unmarked-dose row retires once anyone marks the dose", async () => {
  const st = store();
  const api = new LocalApi(st);
  const { session: hmSession, workspace, ellis } = await hmOnEllis(api, st);
  const cedar = workspace.sites.find((s) => s.name === "Cedar House")!;
  const willow = st.db.sites.find((s) => s.name === "Willow House")!;
  const keppraId = `${ellis.id}-med-keppra`;

  // Narrow Cedar to one candidate dose, two hours in the past, so the
  // site's overdue state turns entirely on this one dose. (Between
  // 00:00–01:00 Central no dose today can be past its window yet; the
  // control half below is skipped in that hour only.)
  const nowMin = centralNowMinutes();
  const doseMin = Math.max(0, nowMin - 120);
  const doseTime = `${String(Math.floor(doseMin / 60)).padStart(2, "0")}:${String(doseMin % 60).padStart(2, "0")}`;
  const overdueGuaranteed = nowMin > doseMin + 60;
  const cedarPeople = workspace.individuals.filter((p) => p.siteId === cedar.id);
  for (const person of cedarPeople) {
    const views = await api.getMedInventory(person.id);
    for (const view of views) {
      if (view.kind !== "scheduled") continue;
      await api.setMedDoseTimes({
        medicationId: view.medicationId,
        doseTimes: view.medicationId === keppraId ? [doseTime] : [],
      });
    }
  }

  // The rows the reminder sweep queued for the HM while the dose was
  // unmarked — one for Cedar, one for Willow (a home the HM cannot load,
  // so no sweep can ever verify it clear: it must survive).
  const now = new Date().toISOString();
  st.db.notifications.push(
    {
      id: "wave7m-bell-cedar",
      agencyId: hmSession.agencyId,
      userId: hmSession.userId,
      roleKey: null,
      type: "med.unrecorded",
      title: "Unmarked medication",
      body: "Cedar House has 1 unmarked dose past the window.",
      deepLink: "/meds",
      entityType: "medication",
      entityId: cedar.id,
      dedupeKey: `med.unrecorded:${cedar.id}:${hmSession.userId}:wave7m`,
      createdAt: now,
      readAt: null,
    },
    {
      id: "wave7m-bell-willow",
      agencyId: hmSession.agencyId,
      userId: hmSession.userId,
      roleKey: null,
      type: "med.unrecorded",
      title: "Unmarked medication",
      body: "Willow House has 1 unmarked dose past the window.",
      deepLink: "/meds",
      entityType: "medication",
      entityId: willow.id,
      dedupeKey: `med.unrecorded:${willow.id}:${hmSession.userId}:wave7m`,
      createdAt: now,
      readAt: null,
    },
  );

  const medRowsFor = (rows: Awaited<ReturnType<typeof api.listNotifications>>, siteId: string) =>
    rows.filter((row) => row.type === "med.unrecorded" && row.entity_id === siteId);

  if (overdueGuaranteed) {
    const control = await api.listNotifications();
    assert.ok(medRowsFor(control, cedar.id).length >= 1, "row stays while the dose is unmarked");
  }

  // A different user (the DSP) marks the dose.
  await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markMedDose({
    medicationId: keppraId,
    doseDate: centralTodayIso(),
    doseTime,
    status: "given",
    lateReason: "Given on the morning pass",
  });

  await api.signIn(login(DEMO_HM_USERNAME));
  const after = await api.listNotifications();
  const cedarAfter = medRowsFor(after, cedar.id);
  assert.ok(cedarAfter.some((row) => row.id === "wave7m-bell-cedar"), "Cedar's row stays listed");
  assert.ok(cedarAfter.every((row) => row.read_at), "and stops counting as unread once the dose was marked");
  assert.ok(medRowsFor(after, willow.id).some((row) => !row.read_at), "an unverifiable home's row is never retired on a guess");
});

// ─── (b) Second-mark refusal (HostedApi, stubbed client) ──────────────────

type StubResult = { data: unknown; error: unknown };

interface HostedStubCtx {
  writes: { table: string; op: string; payload: unknown }[];
  rpcCalls: { name: string; args: Record<string, unknown> }[];
  markSingles: StubResult[];
  insertError: unknown;
  /** When set, the correct_med_dose_mark RPC returns this error. */
  correctionError: unknown;
  single(table: string): StubResult;
  list(table: string): StubResult;
}

class StubQuery implements PromiseLike<StubResult> {
  constructor(
    private readonly table: string,
    private readonly ctx: HostedStubCtx,
  ) {}
  select() { return this; }
  eq() { return this; }
  is() { return this; }
  in() { return this; }
  lt() { return this; }
  gt() { return this; }
  order() { return this; }
  limit() { return this; }
  insert(payload: unknown) {
    this.ctx.writes.push({ table: this.table, op: "insert", payload });
    if (this.table === "med_dose_marks" && this.ctx.insertError) {
      return Promise.resolve({ data: null, error: this.ctx.insertError });
    }
    return this;
  }
  upsert(payload: unknown) {
    this.ctx.writes.push({ table: this.table, op: "upsert", payload });
    return this;
  }
  update() { return this; }
  delete() { return this; }
  async single(): Promise<StubResult> { return this.ctx.single(this.table); }
  async maybeSingle(): Promise<StubResult> { return this.ctx.single(this.table); }
  then<TResult1 = StubResult, TResult2 = never>(
    onfulfilled?: ((value: StubResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.ctx.list(this.table)).then(onfulfilled, onrejected);
  }
}

const HOSTED_AGENCY = "agency-1";
const AVERY_MARK = {
  id: "mark-1",
  marked_by: "user-avery",
  marked_by_name: "Avery Cole",
  marked_at: "2026-11-01T03:40:43.000Z",
  status: "given",
  late: true,
  late_reason: "Recorded after the pass",
};
/** The mark a competing corrector stored while our caller was deciding. */
const WINNER_MARK = {
  id: "mark-1",
  marked_by: "user-nina",
  marked_by_name: "Nina Nurse",
  marked_at: "2026-11-01T03:41:02.000Z",
  status: "missed",
  late: true,
  late_reason: "Corrected first",
};

function stubbedHostedApi() {
  const ctx: HostedStubCtx = {
    writes: [],
    rpcCalls: [],
    markSingles: [{ data: AVERY_MARK, error: null }],
    insertError: null,
    correctionError: null,
    single(table: string): StubResult {
      switch (table) {
        case "agency_roles":
          return { data: { permissions: {} }, error: null };
        case "medications":
          return {
            data: {
              id: "med-1",
              agency_id: HOSTED_AGENCY,
              individual_id: "ind-1",
              name: "Testoprofen",
              strength: "200 mg",
              kind: "scheduled",
              controlled: false,
              pills_per_day: 2,
              remaining_pills: 20,
              last_delivery_on: "2026-10-31",
              last_countdown_on: "2026-10-31",
              source_order_id: null,
            },
            error: null,
          };
        case "med_dose_marks":
          return ctx.markSingles.shift() ?? { data: null, error: null };
        default:
          return { data: null, error: null };
      }
    },
    list(): StubResult {
      return { data: [], error: null };
    },
  };
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "user-harper", email: "hm@example.invalid" } },
      }),
    },
    rpc: async (name: string, args?: Record<string, unknown>) => {
      ctx.rpcCalls.push({ name, args: args ?? {} });
      if (name === "correct_med_dose_mark") {
        return ctx.correctionError
          ? { data: null, error: ctx.correctionError }
          : { data: null, error: null };
      }
      return name === "login_context"
        ? {
            data: {
              profile: {
                id: "user-harper",
                full_name: "Harper Lane",
                email: "hm@example.invalid",
                job_title: "House Manager",
                username: "sim.hm",
                must_change_password: false,
                platform_admin: false,
              },
              membership: {
                agency_id: HOSTED_AGENCY,
                role: "house_manager",
                role_key: "house_manager",
                site_id: "site-1",
                expires_on: null,
              },
              agency: {
                id: HOSTED_AGENCY,
                name: "Northstar Care Simulation",
                agency_code: "NORTHSTAR2-MO",
                status: "active",
              },
            },
            error: null,
          }
        : { data: [], error: null };
    },
    from: (table: string) => new StubQuery(table, ctx),
  };
  return { api: new HostedApi(client as unknown as SupabaseClient), ctx };
}

test("hosted: a plain second attempt refuses naming the giver and writes nothing", async () => {
  const { api, ctx } = stubbedHostedApi();
  const day = centralYesterdayIso();
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: "med-1",
        doseDate: day,
        doseTime: "20:00",
        status: "given",
        lateReason: "Second attempt",
      }),
    { message: "Already given by Avery Cole · 10:40 p.m." },
  );
  assert.deepEqual(
    ctx.writes.filter((w) => w.table === "med_dose_marks"),
    [],
    "the refusal must happen before any write — no upsert overwrite",
  );
  assert.equal(
    ctx.rpcCalls.filter((c) => c.name === "correct_med_dose_mark").length,
    0,
    "a plain attempt never reaches the correction RPC",
  );
});

test("hosted: a deliberate correction goes through the CAS RPC, never an upsert", async () => {
  const { api, ctx } = stubbedHostedApi();
  const day = centralYesterdayIso();
  await api.markMedDose({
    medicationId: "med-1",
    doseDate: day,
    doseTime: "20:00",
    status: "missed",
    baseMarkedAt: AVERY_MARK.marked_at,
    correctionReason: "Corrected after review",
  });
  // The table itself is never written directly for a correction: the
  // compare-and-set lives in the correct_med_dose_mark RPC, keyed on
  // the exact markedAt the caller saw.
  assert.deepEqual(
    ctx.writes.filter((w) => w.table === "med_dose_marks"),
    [],
    "corrections must not upsert — the RPC owns the write",
  );
  const cas = ctx.rpcCalls.filter((c) => c.name === "correct_med_dose_mark");
  assert.equal(cas.length, 1);
  assert.equal(cas[0].args.p_mark_id, AVERY_MARK.id);
  assert.equal(cas[0].args.p_base_marked_at, AVERY_MARK.marked_at);
  assert.equal(cas[0].args.p_status, "missed");
  assert.equal(cas[0].args.p_late, true, "the original Late stamp is kept");
  assert.equal(cas[0].args.p_late_reason, AVERY_MARK.late_reason);
  // T616: the correction reason travels to the RPC (the database requires it).
  assert.equal(cas[0].args.p_correction_reason, "Corrected after review");
});

test("hosted: a correction that loses the CAS race refuses naming the winner", async () => {
  const { api, ctx } = stubbedHostedApi();
  const day = centralYesterdayIso();
  // The pre-check read still shows Avery's mark, so the caller's base
  // passes the browser-side check — but by the time the RPC runs,
  // another corrector (Nina) has already written. The RPC's CAS matches
  // zero rows and raises DOSE_MARK_CONFLICT; the re-read then finds
  // Nina's mark, which is what the refusal must name.
  ctx.markSingles = [
    { data: AVERY_MARK, error: null },
    { data: WINNER_MARK, error: null },
  ];
  ctx.correctionError = {
    code: "P0001",
    message: "DOSE_MARK_CONFLICT",
    details: "The MAR entry changed after it was loaded; reload before correcting.",
  };
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: "med-1",
        doseDate: day,
        doseTime: "20:00",
        status: "given",
        baseMarkedAt: AVERY_MARK.marked_at,
        correctionReason: "Corrected after review",
      }),
    {
      message: alreadyMarkedDoseMessage({
        status: "missed",
        markedByName: WINNER_MARK.marked_by_name,
        markedAt: WINNER_MARK.marked_at,
      }),
    },
  );
  assert.equal(ctx.rpcCalls.filter((c) => c.name === "correct_med_dose_mark").length, 1);
  assert.deepEqual(
    ctx.writes.filter((w) => w.table === "med_dose_marks"),
    [],
    "a lost race must not fall back to a direct write",
  );
});

test("hosted: a first mark inserts, and a lost race refuses with the winner's name", async () => {
  const { api, ctx } = stubbedHostedApi();
  const day = centralYesterdayIso();
  // Pre-check finds nothing; the insert hits the unique index because
  // another session marked first; the re-read finds the winner's mark.
  ctx.markSingles = [
    { data: null, error: null },
    { data: AVERY_MARK, error: null },
  ];
  ctx.insertError = { code: "23505", message: "duplicate key value violates unique constraint" };
  await assert.rejects(
    () =>
      api.markMedDose({
        medicationId: "med-1",
        doseDate: day,
        doseTime: "08:00",
        status: "given",
        lateReason: "Entered from the paper MAR",
      }),
    { message: "Already given by Avery Cole · 10:40 p.m." },
  );
  const writes = ctx.writes.filter((w) => w.table === "med_dose_marks");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].op, "insert", "first marks insert — they never upsert over a race winner");
});

// ─── (d) One row across sweeps (LocalApi, wave 3 retest) ───────────────────

test("repeat sweeps keep one unmarked-dose row, and a read row re-arms on that row", async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-04T20:00:00.000Z") });
  try {
    const st = store();
    const api = new LocalApi(st);
    const { workspace, ellis } = await hmOnEllis(api, st);
    const cedar = workspace.sites.find((s) => s.name === "Cedar House")!;
    const keppraId = `${ellis.id}-med-keppra`;
    for (const person of workspace.individuals.filter((p) => p.siteId === cedar.id)) {
      for (const view of await api.getMedInventory(person.id)) {
        if (view.kind !== "scheduled") continue;
        await api.setMedDoseTimes({
          medicationId: view.medicationId,
          doseTimes: view.medicationId === keppraId ? ["10:00"] : [],
        });
      }
    }
    const cedarRows = async () =>
      (await api.listNotifications()).filter(
        (row) => row.type === "med.unrecorded" && row.entity_id === cedar.id,
      );

    const first = await cedarRows();
    assert.equal(first.length, 1, "the first sweep queues one row");
    assert.equal(first[0].read_at ?? null, null);

    mock.timers.setTime(Date.parse("2026-11-04T23:00:00.000Z"));
    const later = await cedarRows();
    assert.equal(later.length, 1, "three reminder intervals later it is still one row");
    assert.equal(later[0].id, first[0].id);

    await api.markNotificationsRead([first[0].id]);
    mock.timers.setTime(Date.parse("2026-11-04T23:10:00.000Z"));
    assert.ok((await cedarRows())[0].read_at, "read inside the interval stays read");

    mock.timers.setTime(Date.parse("2026-11-05T00:15:00.000Z"));
    const rearmed = await cedarRows();
    assert.equal(rearmed.length, 1, "the reminder re-arms the same row");
    assert.equal(rearmed[0].id, first[0].id);
    assert.equal(rearmed[0].read_at ?? null, null, "and it is unread again");
  } finally {
    mock.timers.reset();
  }
});
