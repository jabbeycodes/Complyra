/**
 * T687 / T688: appointments that clash are asked about before saving, and
 * staff are told when one is saved, changed or removed. The database holds
 * the same rules (supabase/tests/t687_t688_appointment_overlap_notices.sql).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AppointmentOverlapError,
  appointmentAudience,
  appointmentFallbackAudience,
  appointmentNotice,
  appointmentWhen,
  findAppointmentOverlaps,
  overlapLines,
  overlapsToConfirm,
  saveCheckingOverlap,
  visitsOverlap,
} from "./appointmentSafeguards";
import type { CaseloadAppointment } from "./appointments";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import { DEMO_PASSWORD, type Membership } from "./types";

const DAY = "2099-03-10";
const visit = (over: Partial<CaseloadAppointment> = {}) =>
  ({
    id: "v1", agencyId: "a", individualId: "p1", individualName: "Person One", siteId: "maple", siteName: "Maple House",
    startsOn: DAY, startTime: "14:00", endTime: "15:00", timezone: "America/Chicago", consultant: "Dr. Example",
    visitAddress: "", createdBy: "hm", deletedAt: null, completedAt: null, ...over,
  }) as CaseloadAppointment;
const candidate = (over = {}) => ({ ...visit(), id: null, startTime: "14:30", endTime: "15:30", ...over });

test("T687: overlaps are found by real time, not back-to-back, removed or own rows", () => {
  assert.deepEqual(findAppointmentOverlaps(candidate(), [visit()]).samePerson.map((row) => row.id), ["v1"]);
  assert.equal(visitsOverlap(visit(), visit({ startTime: "15:00", endTime: "16:00" })), false);
  assert.equal(findAppointmentOverlaps(candidate(), [visit({ deletedAt: "x" })]).samePerson.length, 0);
  assert.equal(findAppointmentOverlaps({ ...candidate(), id: "v1" }, [visit()]).samePerson.length, 0);
  // 1:00 PM Denver is 2:00 PM Central; 2:00 PM Denver is not.
  assert.equal(visitsOverlap(visit(), visit({ timezone: "America/Denver", startTime: "13:00", endTime: "14:00" })), true);
  assert.equal(visitsOverlap(visit(), visit({ timezone: "America/Denver", startTime: "14:00", endTime: "15:00" })), false);
  // A half-filled form never warns or throws.
  assert.equal(findAppointmentOverlaps(candidate({ startsOn: "", startTime: "" }), [visit()]).samePerson.length, 0);
});

test("T687: the warning says who and when; another home does not count", () => {
  const housemate = visit({ id: "v2", individualId: "p2", individualName: "Person Two" });
  const elsewhere = visit({ id: "v3", individualId: "p3", siteId: "oak" });
  const lines = overlapLines(findAppointmentOverlaps(candidate(), [visit(), housemate, elsewhere]));
  assert.deepEqual(lines, [
    "Person One already sees Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM.",
    "Person Two, also at Maple House, sees Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM. One staff member cannot go to both.",
  ]);
});

test("T687: nothing is saved over a clash without a yes, and a stale screen still asks", async () => {
  const none = { samePerson: [], sameHome: [] };
  const saves: boolean[] = [];
  const save = async (confirmed: boolean) => void saves.push(confirmed);
  assert.equal(await saveCheckingOverlap({ overlaps: { ...none, samePerson: [visit()] }, confirm: async () => false, save }), false);
  assert.equal(saves.length, 0);
  assert.equal(await saveCheckingOverlap({ overlaps: { ...none, samePerson: [visit()] }, confirm: async () => true, save }), true);
  assert.deepEqual(saves, [true]);

  // A yes about a housemate does not cover a clash the screen did not know of.
  const asked: string[][] = [];
  const refusing = async (confirmed: boolean) => {
    if (!confirmed) throw new AppointmentOverlapError("Already booked.");
    saves.push(confirmed);
  };
  const confirm = async (options: { points: string[] }) => { asked.push(options.points); return true; };
  assert.equal(await saveCheckingOverlap({ overlaps: { ...none, sameHome: [visit()] }, confirm, save: refusing }), true);
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1], ["Already booked."]);
  await assert.rejects(
    saveCheckingOverlap({ overlaps: none, confirm, save: async () => { throw new Error("offline"); } }), /offline/,
  );
});

test("T687: a words-only edit of a clashing visit does not ask again; any new time does", () => {
  const overlaps = findAppointmentOverlaps(candidate(), [visit()]);
  const saved = candidate();
  assert.equal(overlapsToConfirm(saved, candidate({ consultant: "Dr. Renamed" }), overlaps).samePerson.length, 0);
  for (const moved of [{ startsOn: "2099-03-11" }, { startTime: "14:15" }, { endTime: "15:45" }, { timezone: "America/Denver" }]) {
    assert.equal(overlapsToConfirm(saved, candidate(moved), overlaps).samePerson.length, 1, JSON.stringify(moved));
  }
  // A new visit has nothing to compare with: it always asks.
  assert.equal(overlapsToConfirm(undefined, candidate(), overlaps).samePerson.length, 1);
});

test("T688: a visit outside Central time names its zone", () => {
  assert.equal(appointmentWhen(visit()), "Tue, Mar 10, 2099, 2:00 PM to 3:00 PM");
  assert.equal(appointmentWhen(visit({ timezone: "America/Denver" })), "Tue, Mar 10, 2099, 2:00 PM to 3:00 PM Mountain time");
  assert.equal(appointmentWhen(visit({ timezone: "UTC" })), "Tue, Mar 10, 2099, 2:00 PM to 3:00 PM UTC");
});

const member = (userId: string, roleKey: string, siteId: string | null): Membership =>
  ({ id: userId, agencyId: "a", userId, role: "dsp", roleKey, siteId, expiresOn: null }) as Membership;
const members = [
  member("hm", "house_manager", "maple"), member("on", "dsp", "maple"), member("off", "dsp", "maple"),
  member("other", "dsp", "oak"), member("admin", "administrator", null), member("auditor", "auditor", "maple"),
];
const audience = (shifts: Parameters<typeof appointmentAudience>[0]["shifts"], createdBy = "hm") =>
  appointmentAudience({ visit: visit({ createdBy }), siteId: "maple", memberships: members, assignments: [], shifts, today: DAY }).sort();
const shift = { siteId: "maple", staffId: "on", status: "published" as const, startsAt: `${DAY}T12:00:00Z`, endsAt: `${DAY}T23:00:00Z` };

test("T688: staff on shift, the house manager and the scheduler are told; the home's staff when nobody is scheduled", () => {
  assert.deepEqual(audience([shift]), ["hm", "on"]);
  assert.deepEqual(audience([shift], "admin"), ["admin", "hm", "on"]);
  assert.deepEqual(audience([]), ["hm", "off", "on"]);
  // A draft shift is not a schedule yet.
  assert.deepEqual(audience([{ ...shift, status: "scheduled" }]), ["hm", "off", "on"]);
});

test("T688: a change says the new time and the old one", () => {
  const { title, body } = appointmentNotice("appointment.changed", "Person One", visit({ startTime: "16:00", endTime: "17:00", visitAddress: "1 Main St" }), visit());
  assert.equal(title, "Appointment changed");
  assert.equal(body, "Person One now sees Dr. Example on Tue, Mar 10, 2099, 4:00 PM to 5:00 PM. Visit at 1 Main St. Before: Dr. Example on Tue, Mar 10, 2099, 2:00 PM to 3:00 PM.");
});

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

test("T687/T688 store: an unconfirmed overlap is refused, and the DSP's bell gets new, changed and cancelled at once", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  // A person the demo DSP works with.
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const person = (await api.loadWorkspace(dsp)).individuals[0];
  await api.signOut();
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = { startsOn: DAY, startTime: "14:00", endTime: "15:00", timezone: "America/Chicago", consultant: "Dr. Example" };
  const { id } = await api.createAppointment({ individualId: person.id, ...draft });
  const second = { ...draft, startTime: "14:30", endTime: "15:30", consultant: "Dr. Second" };
  await assert.rejects(api.createAppointment({ individualId: person.id, ...second }), AppointmentOverlapError);
  const other = await api.createAppointment({ individualId: person.id, ...second, overlapConfirmed: true });
  await api.deleteAppointment(other.id);
  await api.updateAppointment(id, { ...draft, reason: "Check-up" }); // nothing staff act on
  await api.updateAppointment(id, { ...draft, startTime: "16:00", endTime: "17:00" });
  assert.equal((await api.listNotifications({ sweep: false })).filter((row) => row.type.startsWith("appointment.")).length, 0,
    "the scheduler is not sent their own change");
  await api.signOut();

  await api.signIn(login(DEMO_DSP_USERNAME));
  const rows = (await api.listNotifications({ sweep: false })).filter((row) => row.type.startsWith("appointment."));
  const typesFor = (entity: string) => rows.filter((row) => row.entity_id === entity).map((row) => row.type).sort();
  assert.deepEqual(typesFor(id), ["appointment.changed", "appointment.scheduled"]);
  assert.deepEqual(typesFor(other.id), ["appointment.cancelled", "appointment.scheduled"]);
  assert.ok(rows.every((row) => row.deep_link === `/plans/${person.id}#chart-appointments`));
});

test("T749: the fallback is the agency's program managers and administrators, never the person saving", () => {
  const team = [
    ...members, member("pm", "program_manager", null), { ...member("left", "program_manager", null), expiresOn: "2099-03-09" },
    { ...member("elsewhere", "administrator", null), agencyId: "b" },
  ];
  const told = (actorId: string) => appointmentFallbackAudience({ agencyId: "a", actorId, memberships: team, today: DAY }).sort();
  assert.deepEqual(told("admin"), ["pm"]);
  assert.deepEqual(told("pm"), ["admin"]);
});

test("T749 store: a confirmed overlap at a home with no staff reaches the program manager's bell, not the scheduler's", async () => {
  const seed = structuredClone(createEvergreenSeed());
  const person = seed.individuals.find((row) => row.status !== "discharged")!;
  person.siteId = "site-with-no-staff";
  seed.assignments = seed.assignments.filter((row) => row.individualId !== person.id);
  const manager = seed.memberships.find((row) => row.agencyId === person.agencyId && row.roleKey === "program_manager")!;
  const managerUsername = seed.profiles.find((row) => row.id === manager.userId)!.username;
  const api = new LocalApi(new MemoryStore(seed));
  const visits = async () => (await api.listNotifications({ sweep: false })).filter((row) => row.type.startsWith("appointment."));

  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const draft = { startsOn: DAY, startTime: "14:00", endTime: "15:00", timezone: "America/Chicago", consultant: "Dr. Example" };
  await api.createAppointment({ individualId: person.id, ...draft });
  const second = { ...draft, startTime: "14:30", endTime: "15:30", consultant: "Dr. Second" };
  await assert.rejects(api.createAppointment({ individualId: person.id, ...second }), AppointmentOverlapError);
  const { id } = await api.createAppointment({ individualId: person.id, ...second, overlapConfirmed: true });
  assert.equal((await visits()).length, 0, "the person who saved it is not sent it");
  await api.signOut();

  // The second account.
  await api.signIn(login(managerUsername));
  const notice = (await visits()).filter((row) => row.entity_id === id);
  assert.deepEqual(notice.map((row) => row.type), ["appointment.scheduled"]);
  assert.match(notice[0].body, /sees Dr\. Second on .* No one else at the home could be told\.$/);
  assert.equal(notice[0].deep_link, `/plans/${person.id}#chart-appointments`);
});
