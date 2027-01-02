/**
 * X7 (d), review follow-up: a scheduling change and its Activity log entry
 * are one write.
 *
 * Hosted, the hr_shifts_audit / hr_open_shifts_audit triggers write the
 * audit row in the change's own transaction (20261229100000; the static
 * checks are in hrShiftAuditMigration.test.ts). Here: the local demo store
 * writes the entry as part of each save, through the real LocalApi audit
 * log, the real local HR store and the real local open-shift store. The
 * audit log and the schedule are two storage keys: a refused audit write
 * leaves the schedule as it was, and a refused schedule write takes the
 * audit entry back. Either way the save rejects.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import { createHrStore } from "./hrStore";
import { LocalOpenShiftStore, offerHoursToStaff } from "./openShiftStore";
import { shiftAuditEntries, ShiftAuditWriteError, ShiftScheduleWriteError } from "./localShiftAudit";
import * as appTypes from "./types";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const META_KEY = "complyra-v2-meta";
const HR_KEY = "complyrer.hr.v1";
const OPEN_SHIFTS_KEY = "complyra.openShifts.v1";

/** A Map-backed localStorage whose writes of the local api's store can be refused. */
class TestStorage {
  private items = new Map<string, string>();
  refuseMeta = false;
  /** Keys whose writes are refused (a full quota on the bigger payload). */
  refuse = new Set<string>();
  /** Meta writes still allowed before refuseMeta-style refusal starts; null = no limit. */
  metaWritesLeft: number | null = null;
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.refuseMeta && key === META_KEY) throw new Error("QuotaExceededError");
    if (this.refuse.has(key)) throw new Error("QuotaExceededError");
    if (key === META_KEY && this.metaWritesLeft !== null) {
      if (this.metaWritesLeft <= 0) throw new Error("QuotaExceededError");
      this.metaWritesLeft -= 1;
    }
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

const storage = new TestStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });

beforeEach(() => {
  storage.clear();
  storage.refuseMeta = false;
  storage.refuse.clear();
  storage.metaWritesLeft = null;
});

/** Far ahead, so no seeded shift or time off is in the way, and no save is a correction. */
const DAY = "2031-03-";
const at = (day: number, hour: number) => `${DAY}${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;

async function signedInManager() {
  const seed = createEvergreenSeed();
  const store = new MemoryStore(seed);
  const api = new LocalApi(store);
  const membership = seed.memberships.find((row) => row.roleKey === "house_manager")!;
  const profile = seed.profiles.find((row) => row.id === membership.userId)!;
  const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: profile.username, password: PASSWORD });
  const site = seed.sites.find((row) => row.agencyId === session.agencyId)!;
  const dspMembership = seed.memberships.find((row) => row.roleKey === "dsp" && row.agencyId === session.agencyId)!;
  const dsp = seed.profiles.find((row) => row.id === dspMembership.userId)!;
  const hr = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
  const scheduling = () => store.db.audit.filter((row) => row.targetType === "hr_shift" || row.targetType === "hr_open_shift");
  return { api, store, seed, session, site, dsp, hr, scheduling };
}

test("create, change, publish a draft and a bulk fill each write exactly one entry, with the save", async () => {
  const { api, session, site, dsp, hr, scheduling } = await signedInManager();

  const added = await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(3, 13), endsAt: at(3, 21), status: "published", notes: null,
  });
  assert.deepEqual(scheduling().map((row) => row.action), ["shift.created"]);
  assert.equal(scheduling()[0].targetId, added.id);
  assert.equal(scheduling()[0].actorId, session.userId, "the signed-in person, as auth.uid() in the trigger");
  assert.match(scheduling()[0].detail, new RegExp(`^Shift added: .+ at ${site.name} for ${dsp.fullName}$`));

  await hr.updateShift(added.id, { endsAt: at(3, 22) });
  assert.equal(scheduling()[0].action, "shift.updated");
  assert.equal(scheduling().length, 2);

  // A notes-only edit is not a schedule change.
  await hr.updateShift(added.id, { notes: "Bring the house keys" });
  assert.equal(scheduling().length, 2);

  const draft = await hr.createShift({
    siteId: site.id, staffId: null, title: "Draft", startsAt: at(4, 13), endsAt: at(4, 21), status: "scheduled", notes: null,
  });
  assert.match(scheduling()[0].detail, /^Shift added: .+ \(open shift\) \(draft\)$/);
  await hr.updateShift(draft.id, { status: "published" });
  assert.equal(scheduling()[0].action, "shift.published");
  assert.equal(scheduling()[0].targetId, draft.id);
  assert.equal(scheduling().length, 4);

  // "Fill the usual hours" / "Use last week" add rows one by one: one entry per row.
  for (const day of [10, 11, 12]) {
    await hr.createShift({
      siteId: site.id, staffId: null, title: "Coverage", startsAt: at(day, 13), endsAt: at(day, 21), status: "published", notes: null,
    });
  }
  assert.equal(scheduling().length, 7);
  assert.deepEqual(scheduling().slice(0, 3).map((row) => row.action), ["shift.created", "shift.created", "shift.created"]);

  // The Activity log reads the same rows.
  const view = await api.loadWorkspace(session);
  assert.equal(view.activity.filter((row) => row.text === "Shift created").length, 5);
  assert.ok(view.activity.some((row) => row.text === "Shift published"));
  assert.ok(view.activity.some((row) => row.text === "Shift updated"));
});

test("cancel, correct and delete are logged once each, never also as a change", async () => {
  const { site, dsp, hr, scheduling } = await signedInManager();
  const shift = await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(5, 13), endsAt: at(5, 21), status: "published", notes: null,
  });
  await hr.updateShift(shift.id, { status: "cancelled" });
  assert.deepEqual(scheduling().map((row) => row.action), ["shift.cancelled", "shift.created"]);

  const other = await hr.createShift({
    siteId: site.id, staffId: null, title: "Coverage", startsAt: at(6, 13), endsAt: at(6, 21), status: "scheduled", notes: null,
  });
  await hr.deleteShift(other.id);
  assert.equal(scheduling()[0].action, "shift.deleted");
  assert.equal(scheduling().length, 4);

  // A shift that is already over: saved only as a correction, logged only as one.
  const past = await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage",
    startsAt: "2020-02-03T13:00:00.000Z", endsAt: "2020-02-03T21:00:00.000Z",
    status: "published", notes: null, correctionReason: "Worked but never entered",
  });
  assert.equal(scheduling()[0].action, "shift.corrected");
  assert.match(scheduling()[0].detail, /Reason: Worked but never entered$/);
  await hr.updateShift(past.id, { endsAt: "2020-02-03T22:00:00.000Z", correctionReason: "Stayed an hour late" });
  assert.deepEqual(scheduling().slice(0, 2).map((row) => row.action), ["shift.corrected", "shift.corrected"]);
  assert.equal(scheduling().length, 6);
});

test("a failed audit write keeps the schedule as it was, and the save says why", async () => {
  const { store, site, dsp, hr, scheduling } = await signedInManager();
  const kept = await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(7, 13), endsAt: at(7, 21), status: "published", notes: null,
  });
  const before = await hr.listShifts(at(1, 0), at(28, 0));

  // The audit append itself is refused.
  const working = store.db.audit;
  Object.defineProperty(store.db.audit, "unshift", {
    value: () => {
      throw new Error("audit_events insert refused");
    },
    configurable: true,
  });
  await assert.rejects(
    () => hr.createShift({
      siteId: site.id, staffId: null, title: "Coverage", startsAt: at(8, 13), endsAt: at(8, 21), status: "published", notes: null,
    }),
    (err: unknown) => err instanceof ShiftAuditWriteError && /Not saved: the Activity log entry/.test((err as Error).message),
  );
  await assert.rejects(() => hr.updateShift(kept.id, { status: "cancelled" }), ShiftAuditWriteError);
  await assert.rejects(() => hr.deleteShift(kept.id), ShiftAuditWriteError);
  assert.deepEqual(await hr.listShifts(at(1, 0), at(28, 0)), before, "no add, no cancel, no delete was kept");
  delete (working as unknown as { unshift?: unknown }).unshift;

  // The browser refuses to store the audit log: nothing is kept either,
  // and the refused entry is not left behind in memory.
  const entries = scheduling().length;
  storage.refuseMeta = true;
  await assert.rejects(() => hr.updateShift(kept.id, { endsAt: at(7, 22) }), ShiftAuditWriteError);
  assert.equal(scheduling().length, entries);
  assert.equal((await hr.listShifts(at(1, 0), at(28, 0))).find((row) => row.id === kept.id)?.endsAt, kept.endsAt);

  // Once the write works again, the same save goes through with its entry.
  storage.refuseMeta = false;
  await hr.updateShift(kept.id, { endsAt: at(7, 22) });
  assert.equal(scheduling()[0].action, "shift.updated");
  assert.equal(scheduling().length, entries + 1);
});

test("an open-shift posting is logged with the posting, and offering an empty row logs the posting and the cancel", async () => {
  const { session, site, hr, scheduling } = await signedInManager();
  const openShifts = new LocalOpenShiftStore({
    agencyId: session.agencyId,
    userId: session.userId,
    fullName: session.fullName,
    canManageSchedule: true,
    readOnly: false,
    canPostAgencyWide: false,
  });
  const row = await hr.createShift({
    siteId: site.id, staffId: null, title: "Coverage", startsAt: at(9, 13), endsAt: at(9, 21), status: "published", notes: null,
  });
  await offerHoursToStaff({ store: openShifts, hrStore: hr, siteId: site.id, startsAt: row.startsAt, endsAt: row.endsAt, emptyRowId: row.id });
  assert.deepEqual(scheduling().map((entry) => entry.action), ["shift.cancelled", "open_shift.posted", "shift.created"]);
  assert.equal(scheduling()[1].targetType, "hr_open_shift");
  assert.match(scheduling()[1].detail, new RegExp(`^Open shift posted: .+ at ${site.name}$`));

  // A refused audit write refuses the posting too.
  storage.refuseMeta = true;
  const postings = (await openShifts.listOpenShifts()).length;
  await assert.rejects(
    () => openShifts.postOpenShift({
      siteId: site.id, kind: "temporary", audience: "site", title: "Coverage",
      startsAt: at(14, 13), endsAt: at(14, 21), pickupMode: "first_come", slots: 1, notes: "",
    }),
    ShiftAuditWriteError,
  );
  assert.equal((await openShifts.listOpenShifts()).length, postings);
});

test("the decision table matches the trigger: an acknowledgement or reason-only edit writes nothing", () => {
  const row = {
    id: "s1", agencyId: "a1", siteId: "h1", staffId: "u1", status: "published" as const,
    startsAt: at(3, 13), endsAt: at(3, 21),
  };
  const names = { siteName: () => "Test house", staffName: () => "A DSP" };
  assert.deepEqual(shiftAuditEntries({ op: "update", before: row, after: { ...row } }, names), []);
  assert.deepEqual(
    shiftAuditEntries({ op: "update", before: row, after: { ...row, status: "cancelled" }, correctionReason: null }, names).map((e) => e.action),
    ["shift.cancelled"],
  );
  assert.deepEqual(
    shiftAuditEntries({ op: "update", before: { ...row, status: "cancelled" }, after: { ...row, status: "scheduled" } }, names).map((e) => e.action),
    ["shift.updated"],
  );
  assert.deepEqual(
    shiftAuditEntries({ op: "update", before: { ...row, status: "scheduled" }, after: row }, names).map((e) => e.detail),
    [`Shift published: ${shiftAuditEntries({ op: "insert", after: row }, names)[0].detail.slice("Shift added: ".length)}`],
  );
});

/** What a reload would read back: the stored audit log and a fresh HR store over storage. */
async function afterReload(agencyId: string, userId: string) {
  const meta = JSON.parse(storage.getItem(META_KEY) ?? "{}") as { db?: { audit?: Array<{ action: string; targetType: string }> } };
  const audit = (meta.db?.audit ?? []).filter((row) => row.targetType === "hr_shift" || row.targetType === "hr_open_shift");
  const shifts = await createHrStore({ agencyId, userId }).listShifts(at(1, 0), at(28, 0));
  return { audit, shifts };
}

test("a refused schedule write takes the audit entry back: create, update, cancel, delete", async () => {
  const { session, site, dsp, hr, scheduling } = await signedInManager();
  const kept = await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(7, 13), endsAt: at(7, 21), status: "published", notes: null,
  });
  const entries = scheduling().length;
  const before = await afterReload(session.agencyId, session.userId);
  assert.equal(before.audit.length, entries);
  assert.equal(before.shifts.length, 1);

  storage.refuse.add(HR_KEY);
  const attempts: Array<[string, () => Promise<unknown>]> = [
    ["create", () => hr.createShift({
      siteId: site.id, staffId: null, title: "Coverage", startsAt: at(8, 13), endsAt: at(8, 21), status: "published", notes: null,
    })],
    ["update", () => hr.updateShift(kept.id, { endsAt: at(7, 22) })],
    ["cancel", () => hr.updateShift(kept.id, { status: "cancelled" })],
    ["delete", () => hr.deleteShift(kept.id)],
  ];
  for (const [what, attempt] of attempts) {
    await assert.rejects(
      attempt,
      (err: unknown) =>
        err instanceof ShiftScheduleWriteError &&
        !err.auditLeftBehind &&
        /^Not saved: the schedule could not be stored in this browser/.test(err.message),
      what,
    );
    assert.equal(scheduling().length, entries, `${what}: no audit row left in memory`);
    assert.deepEqual(await hr.listShifts(at(1, 0), at(28, 0)), before.shifts, `${what}: no shift change kept in memory`);
    const reloaded = await afterReload(session.agencyId, session.userId);
    assert.equal(reloaded.audit.length, entries, `${what}: no audit row left in storage`);
    assert.deepEqual(reloaded.shifts, before.shifts, `${what}: a reload shows the old schedule`);
  }

  // Storage back: the same save goes through, with its one entry.
  storage.refuse.clear();
  await hr.updateShift(kept.id, { endsAt: at(7, 22) });
  const reloaded = await afterReload(session.agencyId, session.userId);
  assert.equal(reloaded.audit.length, entries + 1);
  assert.equal(reloaded.shifts[0].endsAt, at(7, 22));
});

test("a refused posting write takes the audit entry back", async () => {
  const { session, site, scheduling } = await signedInManager();
  const openShifts = new LocalOpenShiftStore({
    agencyId: session.agencyId, userId: session.userId, fullName: session.fullName,
    canManageSchedule: true, readOnly: false, canPostAgencyWide: false,
  });
  const postings = (await openShifts.listOpenShifts()).length;
  const entries = scheduling().length;
  storage.refuse.add(OPEN_SHIFTS_KEY);
  await assert.rejects(
    () => openShifts.postOpenShift({
      siteId: site.id, kind: "temporary", audience: "site", title: "Coverage",
      startsAt: at(14, 13), endsAt: at(14, 21), pickupMode: "first_come", slots: 1, notes: "",
    }),
    (err: unknown) => err instanceof ShiftScheduleWriteError && !err.auditLeftBehind,
  );
  assert.equal(scheduling().length, entries, "no audit row left in memory");
  assert.equal((await openShifts.listOpenShifts()).length, postings, "no posting kept in memory");
  const reloaded = await afterReload(session.agencyId, session.userId);
  assert.equal(reloaded.audit.length, entries, "no audit row left in storage");
  assert.equal(storage.getItem(OPEN_SHIFTS_KEY), null, "no posting in storage");
});

test("if the entry cannot be taken back either, the save still rejects, says so, and the next save clears it", async () => {
  const { session, site, dsp, hr, scheduling } = await signedInManager();
  const entries = scheduling().length;
  storage.refuse.add(HR_KEY);
  // The audit write works; taking it back is refused too.
  storage.metaWritesLeft = 1;
  await assert.rejects(
    () => hr.createShift({
      siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(15, 13), endsAt: at(15, 21), status: "published", notes: null,
    }),
    (err: unknown) =>
      err instanceof ShiftScheduleWriteError && err.auditLeftBehind && /Activity log may still show it/.test(err.message),
  );
  assert.equal(scheduling().length, entries, "the entry is out of memory already");
  assert.deepEqual(await hr.listShifts(at(1, 0), at(28, 0)), [], "no shift kept");
  assert.equal((await afterReload(session.agencyId, session.userId)).audit.length, entries + 1, "the stored entry is left behind for now");

  // The next save that works rewrites the audit log without it.
  storage.refuse.clear();
  storage.metaWritesLeft = null;
  await hr.createShift({
    siteId: site.id, staffId: dsp.id, title: "Coverage", startsAt: at(16, 13), endsAt: at(16, 21), status: "published", notes: null,
  });
  const reloaded = await afterReload(session.agencyId, session.userId);
  assert.equal(reloaded.audit.length, entries + 1, "only the new save's entry");
  assert.equal(reloaded.shifts.length, 1);
});

test("a pick-up or bid approval whose shift cannot be saved is refused, and the posting stays open", async () => {
  const { session, site, dsp, hr, scheduling } = await signedInManager();
  const manager = new LocalOpenShiftStore({
    agencyId: session.agencyId, userId: session.userId, fullName: session.fullName,
    canManageSchedule: true, readOnly: false, canPostAgencyWide: false,
  });
  const staff = new LocalOpenShiftStore({
    agencyId: session.agencyId, userId: dsp.id, fullName: dsp.fullName,
    canManageSchedule: false, readOnly: false, canPostAgencyWide: false,
  });
  const posting = { siteId: site.id, kind: "temporary", audience: "site", title: "Coverage", slots: 1, notes: "" } as const;
  const direct = await manager.postOpenShift({ ...posting, startsAt: at(17, 13), endsAt: at(17, 21), pickupMode: "first_come" });
  const byBid = await manager.postOpenShift({ ...posting, startsAt: at(19, 13), endsAt: at(19, 21), pickupMode: "approval" });
  assert.equal(await staff.respond(byBid, "pick_up"), "requested");
  const bid = (await manager.listResponses()).find((row) => row.openShiftId === byBid)!;
  const entries = scheduling().length;

  for (const [key, refusal] of [[HR_KEY, ShiftScheduleWriteError], [META_KEY, ShiftAuditWriteError]] as const) {
    storage.refuse.add(key);
    await assert.rejects(() => staff.respond(direct, "pick_up"), refusal, `pick-up, ${key} refused`);
    await assert.rejects(() => manager.decideBid(bid.id, true), refusal, `approval, ${key} refused`);
    storage.refuse.clear();
    for (const id of [direct, byBid]) {
      const row = (await manager.listOpenShifts()).find((shift) => shift.id === id)!;
      assert.deepEqual([row.status, row.filledCount], ["open", 0], "still open to pick up");
    }
    assert.equal(scheduling().length, entries, "no Activity entry");
    assert.deepEqual(await hr.listShifts(at(1, 0), at(28, 0)), [], "no shift");
  }

  // Storage back: the same two go through, one shift and one entry each.
  assert.equal(await staff.respond(direct, "pick_up"), "picked_up");
  assert.equal(await manager.decideBid(bid.id, true), "approved");
  assert.equal(scheduling().length, entries + 2);
  assert.equal((await hr.listShifts(at(1, 0), at(28, 0))).length, 2);
});

test("an approved swap logs one change per shift, in the same save; a denied one logs none", async () => {
  const { session, seed, site, dsp, scheduling } = await signedInManager();
  const other = seed.memberships.find((row) => row.roleKey === "dsp" && row.agencyId === session.agencyId && row.userId !== dsp.id)!;
  const swapHr = createHrStore({
    agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey,
    swapScope: {
      roleKey: "program_manager", siteId: null, assignmentSiteIds: [site.id],
      staffDirectory: [dsp.id, other.userId].map((id) => ({ id, siteId: site.id })),
    },
  });
  const shift = (day: number, staffId: string) =>
    swapHr.createShift({ siteId: site.id, staffId, title: "Coverage", startsAt: at(day, 13), endsAt: at(day, 21), status: "published", notes: null });
  const offered = await shift(21, dsp.id);
  const requested = await shift(22, other.userId);
  const denied = await shift(23, dsp.id);
  const offer = (offeredShiftId: string, requestedShiftId?: string) =>
    swapHr.createShiftSwap({ offeredShiftId, targetStaffId: other.userId, requestedShiftId, onBehalfOfStaffId: dsp.id });
  const exchange = await offer(offered.id, requested.id);
  const refusal = await offer(denied.id);
  const entries = scheduling().length;
  const staffOf = async () => Object.fromEntries((await swapHr.listShifts(at(1, 0), at(28, 0))).map((row) => [row.id, row.staffId]));
  const before = await staffOf();

  // Either write refused: nobody moves, the swap still waits, nothing is logged.
  for (const [key, error] of [[HR_KEY, ShiftScheduleWriteError], [META_KEY, ShiftAuditWriteError]] as const) {
    storage.refuse.add(key);
    await assert.rejects(() => swapHr.decideShiftSwap(exchange.id, true, session.userId), error);
    storage.refuse.clear();
    assert.deepEqual(await staffOf(), before);
    assert.equal((await swapHr.listShiftSwaps()).find((row) => row.id === exchange.id)?.status, "pending");
    assert.equal((await afterReload(session.agencyId, session.userId)).audit.length, entries);
  }

  await swapHr.decideShiftSwap(refusal.id, false, session.userId);
  assert.equal(scheduling().length, entries, "a denied swap changes no shift");

  assert.equal((await swapHr.decideShiftSwap(exchange.id, true, session.userId)).status, "approved");
  const added = scheduling().slice(0, scheduling().length - entries);
  const moves = added.map((row) => [row.action, row.targetId, (row.metadata?.before as { staff_id: string }).staff_id, row.metadata?.staff_id]);
  assert.deepEqual(
    moves.sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    [["shift.updated", offered.id, dsp.id, other.userId], ["shift.updated", requested.id, other.userId, dsp.id]]
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  );
  const reloaded = await afterReload(session.agencyId, session.userId);
  assert.equal(reloaded.audit.length, entries + 2);
  assert.equal(reloaded.shifts.find((row) => row.id === offered.id)?.staffId, other.userId);
});
