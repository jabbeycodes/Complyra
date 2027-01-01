import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { todayIso } from "./chart";
import {
  ITEM_21_KEY,
  WEEKLY_CHECKLIST_ITEMS,
  applyItem21,
  blankItemNumbers,
  buildChecklistItems,
  checklistSiteOptions,
  computeItem21,
  deadlineMondayIso,
  deadlinePassed,
  resolveChecklistSiteId,
  weekOfSundayIso,
} from "./hmChecklist";

function store() {
  const db = structuredClone(createEvergreenSeed());
  // Checklist tests assign a blank week. The walkthrough seed is already filled.
  db.weeklyChecklists = [];
  return new MemoryStore(db);
}

function login(username: string) {
  return {
    agencyCode: DEMO_AGENCY_CODE,
    username,
    password: DEMO_PASSWORD,
  };
}

test("checklist has 26 Complyrer-original items with item 21 as the training item", () => {
  assert.equal(WEEKLY_CHECKLIST_ITEMS.length, 26);
  assert.equal(
    WEEKLY_CHECKLIST_ITEMS.find((i) => i.key === ITEM_21_KEY)?.prompt,
    "All staff fully trained and signed off on trainings and delegations",
  );
  assert.equal(
    WEEKLY_CHECKLIST_ITEMS.find((i) => i.key === "c1")?.prompt,
    "Daily staff documentation reviewed — gaps addressed, then re-verified",
  );
  const fresh = buildChecklistItems();
  assert.equal(fresh.length, 26);
  assert.ok(fresh.every((item) => item.answer === null));
  assert.deepEqual(blankItemNumbers(fresh).length, 26);
  assert.equal(
    fresh.find((item) => item.key === ITEM_21_KEY)?.autoComputed,
    true,
  );
});

test("week normalization and Monday-4pm deadline helpers", () => {
  // 2026-09-13 is a Sunday.
  assert.equal(weekOfSundayIso("2026-09-13"), "2026-09-13");
  assert.equal(weekOfSundayIso("2026-09-16"), "2026-09-13");
  assert.equal(weekOfSundayIso("2026-09-19"), "2026-09-13");
  assert.equal(deadlineMondayIso("2026-09-13"), "2026-09-14");
  assert.equal(
    deadlinePassed("2026-09-13", new Date("2026-09-14T15:59:59")),
    false,
  );
  assert.equal(
    deadlinePassed("2026-09-13", new Date("2026-09-14T16:00:00")),
    true,
  );
  assert.equal(
    deadlinePassed("2026-09-13", new Date("2026-09-15T09:00:00")),
    true,
  );
});

test("item 21 auto-compute: Y when all signed off, N naming the pending", () => {
  assert.deepEqual(computeItem21([]), {
    answer: "N",
    note: "No staff roster on file for this home — verify training manually before answering Yes.",
  });
  const all = computeItem21([
    { staffId: "a", staffName: "Amy", fullySignedOff: true },
    { staffId: "b", staffName: "Bob", fullySignedOff: true },
  ]);
  assert.equal(all.answer, "Y");
  const some = computeItem21([
    { staffId: "a", staffName: "Amy", fullySignedOff: true },
    { staffId: "b", staffName: "Bob", fullySignedOff: false },
  ]);
  assert.equal(some.answer, "N");
  assert.match(some.note, /Bob/);
  const stamped = applyItem21(buildChecklistItems(), some);
  const item21 = stamped.find((item) => item.key === ITEM_21_KEY)!;
  assert.equal(item21.answer, "N");
  assert.equal(item21.autoComputed, true);
});

test("admin assigns, HM fills every item and submits with attestation", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const site = ws.sites[0];
  const hmStaff = ws.staff.find((s) => s.roleKey === "house_manager")!;
  const week = weekOfSundayIso(todayIso());

  const created = await api.assignWeeklyChecklist({
    siteId: site.id,
    hmUserId: hmStaff.id,
    weekOf: week,
  });
  assert.equal(created.items.length, 26);
  assert.equal(created.status, "open");
  assert.ok(created.items.find((i) => i.key === ITEM_21_KEY)!.answer !== null);

  const hm = await api.signIn(login(hmStaff.username));
  assert.equal(hm.userId, hmStaff.id);
  for (const item of created.items) {
    if (item.key === ITEM_21_KEY) continue;
    await api.answerChecklistItem(created.id, item.key, "Y");
  }
  const entry = await api.addServiceLogEntry(created.id, {
    kind: "call_in",
    detail: "Alex called in sick Tuesday.",
    staffName: "Alex Morgan",
  });
  assert.equal(entry.kind, "call_in");

  await api.submitWeeklyChecklist(created.id, hmStaff.name);
  const [submitted] = await api.listWeeklyChecklists({ siteId: site.id });
  assert.equal(submitted.status, "submitted");
  assert.equal(submitted.attestation?.signedBy, hmStaff.name);
  assert.ok(submitted.attestation?.signedAt);
  assert.equal(submitted.serviceLogs.length, 1);
});

test("submit rejects blank items, naming them", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const site = ws.sites[0];
  const hmStaff = ws.staff.find((s) => s.roleKey === "house_manager")!;
  const created = await api.assignWeeklyChecklist({
    siteId: site.id,
    hmUserId: hmStaff.id,
    weekOf: weekOfSundayIso(todayIso()),
  });
  await api.signIn(login(hmStaff.username));
  await api.answerChecklistItem(created.id, "c1", "Y");
  await assert.rejects(
    () => api.submitWeeklyChecklist(created.id, hmStaff.name),
    /do not leave blanks.*#2/,
  );
});

test("only PM/admin can assign; item 21 cannot be answered by hand", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const site = ws.sites[0];
  const hmStaff = ws.staff.find((s) => s.roleKey === "house_manager")!;
  const created = await api.assignWeeklyChecklist({
    siteId: site.id,
    hmUserId: hmStaff.id,
    weekOf: weekOfSundayIso(todayIso()),
  });

  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(
    () =>
      api.assignWeeklyChecklist({
        siteId: site.id,
        hmUserId: hmStaff.id,
        weekOf: weekOfSundayIso(todayIso()),
      }),
    /Only a PM or agency administrator/,
  );

  await api.signIn(login(hmStaff.username));
  await assert.rejects(
    () => api.answerChecklistItem(created.id, ITEM_21_KEY, "Y"),
    /auto-checked/,
  );
  await assert.rejects(
    () => api.assignWeeklyChecklist({
      siteId: site.id,
      hmUserId: hmStaff.id,
      weekOf: weekOfSundayIso(todayIso()),
    }),
    /Only a PM or agency administrator/,
  );
});

test("rollover locks prior open weeks as overdue and is idempotent", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const site = ws.sites[0];
  const hmStaff = ws.staff.find((s) => s.roleKey === "house_manager")!;
  const currentWeek = weekOfSundayIso(todayIso());

  await api.assignWeeklyChecklist({
    siteId: site.id,
    hmUserId: hmStaff.id,
    weekOf: currentWeek,
  });
  const priorWeek = "2026-09-06"; // a Sunday before the current week
  const prior =
    priorWeek === currentWeek
      ? null
      : await api.assignWeeklyChecklist({
          siteId: site.id,
          hmUserId: hmStaff.id,
          weekOf: priorWeek,
        });
  if (!prior) {
    // The "current week" is the fixture week itself; simulate staleness by
    // rolling twice after locking manually is not possible, so just verify
    // idempotency of the fresh-week path.
    const first = await api.rolloverWeeklyChecklists();
    const second = await api.rolloverWeeklyChecklists();
    assert.equal(second.created, 0);
    assert.equal(second.locked, 0);
    assert.ok(first.created >= 0);
    return;
  }

  const first = await api.rolloverWeeklyChecklists();
  assert.equal(first.locked, 1);
  const rows = await api.listWeeklyChecklists({ weekOf: priorWeek });
  assert.equal(rows[0].status, "overdue");
  // Locked weeks reject edits.
  await api.signIn(login(hmStaff.username));
  await assert.rejects(
    () => api.answerChecklistItem(prior.id, "c1", "Y"),
    /no longer open/,
  );

  const second = await api.rolloverWeeklyChecklists();
  assert.deepEqual(second, { created: 0, locked: 0 });
});

test("HM lists only their own checklists", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const hms = ws.staff.filter((s) => s.roleKey === "house_manager");
  assert.ok(hms.length >= 1);
  const site = ws.sites[0];
  await api.assignWeeklyChecklist({
    siteId: site.id,
    hmUserId: hms[0].id,
    weekOf: weekOfSundayIso(todayIso()),
  });
  await api.signIn(login(hms[0].username));
  const mine = await api.listWeeklyChecklists();
  assert.ok(mine.length >= 1);
  assert.ok(mine.every((c) => c.assignedToUserId === hms[0].id));
});

test("assign reuses the open instance for a site/week (idempotent)", async () => {
  const api = new LocalApi(store());
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const ws = await api.loadWorkspace(admin);
  const site = ws.sites[0];
  const hmStaff = ws.staff.find((s) => s.roleKey === "house_manager")!;
  const input = {
    siteId: site.id,
    hmUserId: hmStaff.id,
    weekOf: weekOfSundayIso(todayIso()),
  };
  const first = await api.assignWeeklyChecklist(input);
  const second = await api.assignWeeklyChecklist(input);
  assert.equal(first.id, second.id);
  const rows = await api.listWeeklyChecklists({ weekOf: input.weekOf });
  assert.equal(rows.filter((c) => c.siteId === site.id).length, 1);
});

// Batch 19 mirror: the rollover runs under the signed-in user's own
// session (the HM checklist page mounts it). Creation scope must match
// the hosted insert policy (20261031200000): oversight roles open every
// home's week, a house manager opens only their own row, a DSP opens
// nothing. The stock seed has one HM (James Wilson, Willow); add a
// second HM membership at Cedar so an over-broad rollover would create
// a row the caller has no right to create.
function twoHmStore() {
  const db = structuredClone(createEvergreenSeed());
  db.weeklyChecklists = [];
  const cedar = db.sites.find((s) => s.name.includes("Cedar"))!;
  const taylor = db.profiles.find((p) => p.username === "taylor.reed")!;
  db.memberships.push({
    id: "test-membership-hm-cedar",
    agencyId: cedar.agencyId,
    userId: taylor.id,
    role: "manager",
    roleKey: "house_manager",
    siteId: cedar.id,
    expiresOn: null,
  });
  return new MemoryStore(db);
}

test("rollover as a house manager opens only their own home's row", async () => {
  const api = new LocalApi(twoHmStore());
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const result = await api.rolloverWeeklyChecklists();
  assert.equal(result.created, 1);
  const mine = await api.listWeeklyChecklists();
  assert.equal(mine.length, 1);
  assert.equal(mine[0].assignedToUserId, hm.userId);
  // As oversight, confirm no Cedar row was created by the HM's rollover.
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const all = await api.listWeeklyChecklists();
  assert.equal(all.length, 1);
});

test("rollover as a DSP creates no checklist rows", async () => {
  const api = new LocalApi(twoHmStore());
  await api.signIn(login(DEMO_DSP_USERNAME));
  const result = await api.rolloverWeeklyChecklists();
  assert.equal(result.created, 0);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const all = await api.listWeeklyChecklists();
  assert.equal(all.length, 0);
});

test("rollover as oversight still opens every home's week", async () => {
  const api = new LocalApi(twoHmStore());
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const result = await api.rolloverWeeklyChecklists();
  assert.equal(result.created, 2);
});

test("checklistSiteOptions lists only houses that have lists, in name order (batch 55)", () => {
  const options = checklistSiteOptions(
    [{ siteId: "site-j" }, { siteId: "site-m" }, { siteId: "site-j" }],
    [
      { id: "site-m", name: "Maple House" },
      { id: "site-j", name: "Juniper House" },
      { id: "site-x", name: "No Lists House" },
    ],
  );
  assert.deepEqual(options, [
    { id: "site-j", name: "Juniper House" },
    { id: "site-m", name: "Maple House" },
  ]);
});

test("resolveChecklistSiteId honors pick, stored shell pick, then membership home — never list order (batch 55)", () => {
  const options = [
    { id: "site-j", name: "Juniper House" },
    { id: "site-m", name: "Maple House" },
  ];
  // The viewer's explicit pick wins while that house still has lists.
  assert.equal(
    resolveChecklistSiteId({ options, chosenSiteId: "site-m", storedSiteId: "site-j", sessionSiteId: "site-j" }),
    "site-m",
  );
  // A stale pick falls back to the phone shell's remembered home.
  assert.equal(
    resolveChecklistSiteId({ options, chosenSiteId: "site-gone", storedSiteId: "site-m", sessionSiteId: "site-j" }),
    "site-m",
  );
  // Then the membership home.
  assert.equal(
    resolveChecklistSiteId({ options, chosenSiteId: null, storedSiteId: null, sessionSiteId: "site-m" }),
    "site-m",
  );
  // No signals: the deterministic first option by name, not array order.
  assert.equal(
    resolveChecklistSiteId({ options, chosenSiteId: null, storedSiteId: null, sessionSiteId: null }),
    "site-j",
  );
  assert.equal(
    resolveChecklistSiteId({ options: [], chosenSiteId: "site-m", storedSiteId: null, sessionSiteId: null }),
    null,
  );
});

test("D55: item 21 never fails or cites anyone on training hours", () => {
  // The feed carries sign-off state only — there is no hours input to fail on.
  const feed = [
    { staffId: "a", staffName: "Amy", fullySignedOff: true },
    { staffId: "b", staffName: "Bob", fullySignedOff: false },
  ];
  for (const rows of [[], feed.slice(0, 1), feed]) {
    const { note } = computeItem21(rows);
    assert.doesNotMatch(note, /hour/i, note);
  }
  assert.equal(computeItem21(feed.slice(0, 1)).answer, "Y");
});

test("someone who oversees every house can pick every house, and opens on one that has a checklist", () => {
  const sites = [
    { id: "site-a", name: "Aspen House" },
    { id: "site-j", name: "Juniper House" },
    { id: "site-m", name: "Maple House" },
  ];
  const options = checklistSiteOptions([{ siteId: "site-m" }], sites, true);
  assert.deepEqual(options.map((option) => option.id), ["site-a", "site-j", "site-m"]);
  const pick = (chosenSiteId: string | null) =>
    resolveChecklistSiteId({ options, chosenSiteId, storedSiteId: null, sessionSiteId: null });
  assert.equal(pick(null), "site-m", "with no pick, a house with a checklist opens first");
  assert.equal(pick("site-a"), "site-a", "a house without one can still be picked");
});

test("item 21 names every person it counts", () => {
  const staff = Array.from({ length: 8 }, (_, i) => ({ staffId: `s${i}`, staffName: `Person ${i + 1}`, fullySignedOff: false }));
  const { note } = computeItem21(staff);
  assert.match(note, /^8 of 8 staff not fully signed off: /);
  assert.equal(note.replace(/^.*?: /, "").split(", ").length, 8);
});
