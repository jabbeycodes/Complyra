/**
 * X6: a follow-up recorded when an appointment is completed (the signed
 * consultation packet's "Follow-up required? / date / details") must reach
 * the places follow-ups are surfaced — the deadline timeline ("What is due
 * next?") and the Individual's chart (Health · Overview). It used to be
 * written to the form and read by nothing but the form and its PDF, in the
 * local store and hosted alike.
 *
 * It stays open until staff book it: an appointment linked to the form
 * (followUpForFormId / follow_up_for_form_id). Any other visit with the same
 * consultant, whenever it was booked, leaves it open.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME, createEvergreenSeed } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import { addDaysIso, centralTodayIso as todayIso } from "./menuRecords";
import {
  appointmentFollowUps,
  followUpBookingChoices,
  type ConsultationForm,
  type SaveConsultationFormInput,
} from "./consultationForms";
import { buildTimeline, type TimelineFacts } from "./deadlineTimeline";
import type { Appointment } from "./appointments";
import { auditSourceRecords, selectAuditSources } from "./auditSourceRecords";
import HealthCard from "../features/HealthCard";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

function signedWithFollowUp(appointmentId: string, followUpDate: string): SaveConsultationFormInput {
  return {
    appointmentId,
    status: "signed",
    reasonForVisit: "Seizure check",
    findings: "Stable. Continue current dose.",
    ordersAndChanges: "",
    medicationChanges: "",
    comments: "",
    followUpRequired: true,
    followUpDate,
    followUpDetails: "Recheck levels in three months.",
    providerName: "The neurologist",
    providerSignature: PNG,
    signedOn: todayIso(),
  };
}

/** The timeline facts, mapped the way the Command Center maps them. */
function timelineFacts(
  followUps: Awaited<ReturnType<LocalApi["listAppointmentFollowUps"]>>,
  individuals: { id: string; name: string; site: string }[],
): TimelineFacts {
  return {
    now: new Date(),
    certificates: [],
    trainings: [],
    planRenewals: [],
    checklists: [],
    medications: [],
    correctiveActions: [],
    providerRecertification: null,
    appointmentFollowUps: followUps.flatMap((followUp) => {
      const person = individuals.find((row) => row.id === followUp.individualId);
      return person ? [{ ...followUp, individualName: person.name, siteName: person.site }] : [];
    }),
  };
}

function renderHealthCard(
  appointments: Appointment[],
  followUps: React.ComponentProps<typeof HealthCard>["followUps"],
) {
  const noop = async () => undefined;
  const saved = async () => true;
  // Nothing here makes a packet. Never returning fits any result type
  // onGenerate has, and a call would fail the test instead of passing quietly.
  const noPacket = async (): Promise<never> => {
    throw new Error("This test does not make a packet");
  };
  return renderToStaticMarkup(
    React.createElement(HealthCard, {
      individualName: "Individual A",
      defaultVisitAddress: "",
      appointments,
      followUps,
      profile: { allergies: [], allergiesStamp: null } as never,
      canManage: true,
      canComplete: true,
      overlapsFor: () => ({ samePerson: [], sameHome: [] }),
      onCreate: saved,
      onUpdate: saved,
      onDelete: noop,
      onGenerate: noPacket,
      onComplete: noop,
      onOpenConsultation: noop,
      onSaveAllergies: async () => true,
    }),
  );
}

test("local: a follow-up recorded at completion reaches the timeline and the chart", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const nurse = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_NURSE_USERNAME,
    password: DEMO_PASSWORD,
  });
  const person = (await api.loadWorkspace(nurse)).individuals[0];
  // A visit today with a clinic the Individual has no other visit with.
  const { id: appointmentId } = await api.createAppointment({
    individualId: person.id,
    startsOn: todayIso(),
    startTime: "09:00",
    endTime: "10:00",
    timezone: "America/Chicago",
    consultant: "Neurology clinic",
    specialty: "Neurology",
  });
  const appointment = (await api.loadWorkspace(nurse)).planStacks
    .find((stack) => stack.individualId === person.id)!
    .appointments.find((appt) => appt.id === appointmentId)!;
  const followUpOn = addDaysIso(todayIso(), 5);

  await api.saveConsultationForm(signedWithFollowUp(appointment.id, followUpOn));
  await api.completeAppointment({
    appointmentId: appointment.id,
    file: new File(["%PDF-1.4 packet"], "packet.pdf", { type: "application/pdf" }),
  });

  // The chart's data: this Individual's open follow-ups.
  const onChart = await api.listAppointmentFollowUps(person.id);
  const followUp = onChart.find((row) => row.appointmentId === appointment.id);
  assert.ok(followUp, "the follow-up is listed for the Individual's chart");
  assert.equal(followUp.followUpOn, followUpOn);
  assert.equal(followUp.consultant, appointment.consultant);
  assert.equal(followUp.details, "Recheck levels in three months.");
  assert.ok(onChart.every((row) => row.individualId === person.id));

  // The chart renders it on Health · Overview (the default tab).
  const after = await api.loadWorkspace(nurse);
  const html = renderHealthCard(
    after.planStacks.find((stack) => stack.individualId === person.id)!.appointments,
    onChart,
  );
  assert.match(html, /Follow-ups/);
  assert.match(html, /Recheck levels in three months\./);

  // The follow-up view: the agency-wide deadline timeline.
  const agencyWide = await api.listAppointmentFollowUps();
  const timeline = buildTimeline(timelineFacts(agencyWide, after.individuals));
  const item = timeline.find((row) => row.id === `appointment-follow-up:${followUp.id}`);
  assert.ok(item, "the follow-up is on the deadline timeline");
  assert.equal(item.kind, "appointment-follow-up");
  assert.equal(item.dueOn, followUpOn);
  assert.equal(item.urgency, "this-week");
  assert.equal(item.personName, person.name);
  assert.equal(item.deepLink, `/plans/${person.id}#chart-appointments`);

  // Opening it there shows its source record, not "source is unavailable".
  const sources = selectAuditSources(
    auditSourceRecords({
      actions: [], certs: [], clearance: [], checklists: [], staff: [], sites: [], requirements: [],
      individuals: after.individuals,
      appointmentFollowUps: agencyWide,
    } as never),
    [item.id],
  );
  assert.equal(sources.length, 1, "Audit Me can open the follow-up's source record");
  assert.equal(sources[0].scoreFact, false, "a follow-up never moves the score");

  const isOpen = async () =>
    (await api.listAppointmentFollowUps(person.id)).some((row) => row.id === followUp.id);

  // A later visit with the same consultant that staff did not book for it
  // leaves it open.
  await api.createAppointment({
    individualId: person.id,
    startsOn: addDaysIso(followUpOn, -2),
    startTime: "13:00",
    endTime: "14:00",
    timezone: appointment.timezone,
    consultant: appointment.consultant,
  });
  assert.equal(await isOpen(), true, "an unlinked visit does not book the follow-up");

  // Booking the follow-up visit for it closes it.
  const { id: bookingId } = await api.createAppointment({
    individualId: person.id,
    startsOn: followUpOn,
    startTime: "09:00",
    endTime: "10:00",
    timezone: appointment.timezone,
    consultant: appointment.consultant,
    followUpForFormId: followUp.id,
  });
  assert.equal(await isOpen(), false, "a booked follow-up visit is no longer an open follow-up");
  const booked = (await api.listAppointmentFollowUps(person.id, { includeBooked: true }))
    .find((row) => row.id === followUp.id);
  assert.equal(booked?.bookedAppointmentId, bookingId, "the chart can name the booking");

  // An edit that leaves the link out keeps it; removing the booking reopens it.
  const bookingRow = () =>
    api.listAppointments(person.id).then((rows) => rows.find((row) => row.id === bookingId)!);
  const { followUpForFormId: _unused, ...withoutLink } = await bookingRow();
  await api.updateAppointment(bookingId, { ...withoutLink, reason: "Bring the lab slip" });
  assert.equal((await bookingRow()).followUpForFormId, followUp.id);
  assert.equal(await isOpen(), false);
  await api.deleteAppointment(bookingId);
  assert.equal(await isOpen(), true, "removing the linked booking reopens the follow-up");
});

test("local: a follow-up link must name a follow-up on the same Individual's chart", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const nurse = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_NURSE_USERNAME,
    password: DEMO_PASSWORD,
  });
  const [person, other] = (await api.loadWorkspace(nurse)).individuals;
  const visitDraft = {
    startsOn: todayIso(), startTime: "07:00", endTime: "07:30",
    timezone: "America/Chicago", consultant: "Neurology clinic",
  };
  const { id: visitId } = await api.createAppointment({ individualId: person.id, ...visitDraft });
  const form = await api.saveConsultationForm(signedWithFollowUp(visitId, addDaysIso(todayIso(), 60)));
  await assert.rejects(
    api.createAppointment({
      individualId: other.id, ...visitDraft, startsOn: addDaysIso(todayIso(), 60), followUpForFormId: form.id,
    }),
    /not on this Individual's chart/,
  );
  await assert.rejects(
    api.updateAppointment(visitId, { ...visitDraft, followUpForFormId: form.id }),
    /cannot be the follow-up to itself/,
  );
  await assert.rejects(
    api.createAppointment({
      individualId: person.id, ...visitDraft, startsOn: addDaysIso(todayIso(), 60), followUpForFormId: "no-such-form",
    }),
    /not on this Individual's chart/,
  );
  assert.equal((await api.listAppointmentFollowUps(person.id)).length >= 1, true, "still open");
});

test("open follow-ups: only answered, dated follow-ups on live, recorded visits", () => {
  const appt = (id: string, extra: Partial<Appointment> = {}) =>
    ({
      id,
      agencyId: "agency-1",
      individualId: "individual-1",
      startsOn: "2026-11-01",
      startTime: "09:00",
      endTime: "10:00",
      timezone: "America/Chicago",
      consultant: "Neurology clinic",
      specialty: "Neurology",
      reason: "",
      deletedAt: null,
      completedAt: "2026-11-01T16:00:00.000Z",
      ...extra,
    }) as Appointment;
  const form = (id: string, appointmentId: string, extra: Record<string, unknown> = {}) =>
    ({
      id,
      agencyId: "agency-1",
      individualId: "individual-1",
      appointmentId,
      status: "signed",
      followUpRequired: true,
      followUpDate: "2027-02-01",
      followUpDetails: "",
      ...extra,
    }) as never;
  const rows = appointmentFollowUps(
    [
      form("f-open", "a-open"),
      form("f-none", "a-none", { followUpRequired: false, followUpDate: null }),
      form("f-removed", "a-removed"),
      form("f-draft-scheduled", "a-draft", { status: "draft" }),
      form("f-draft-completed", "a-draft-done", { status: "draft" }),
    ],
    [
      appt("a-open"),
      appt("a-none"),
      appt("a-removed", { deletedAt: "2026-11-02T00:00:00.000Z" }),
      appt("a-draft", { completedAt: null }),
      appt("a-draft-done"),
      // Another clinic's later visit does not close the neurology follow-up.
      appt("a-other", { startsOn: "2026-12-01", consultant: "Dental office", completedAt: null }),
    ],
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ["f-draft-completed", "f-open"],
  );
  assert.equal(rows[1].visitOn, "2026-11-01");
  assert.equal(rows[1].specialty, "Neurology");
});

test("only a booking linked to the follow-up closes it; removing it reopens, relinking closes", () => {
  // The owner's case: a form signed November 1 asks for a February
  // follow-up. A routine visit with the same consultant, created November 2
  // for December, is not that follow-up.
  const visit = {
    id: "a-visit", agencyId: "agency-1", individualId: "individual-1",
    startsOn: "2026-11-01", startTime: "09:00", endTime: "10:00", timezone: "America/Chicago",
    consultant: "Neurology clinic", specialty: "Neurology", reason: "",
    createdAt: "2026-10-01T15:00:00.000Z",
    deletedAt: null, completedAt: "2026-11-01T16:00:00.000Z",
  } as Appointment;
  const signedAt = "2026-11-01T17:00:00.000Z";
  const form = {
    id: "f-1", agencyId: "agency-1", individualId: "individual-1", appointmentId: "a-visit",
    status: "signed", followUpRequired: true, followUpDate: "2027-02-01", followUpDetails: "Recheck in three months.",
    signedAt, createdAt: "2026-11-01T16:30:00.000Z", updatedAt: signedAt,
  } as unknown as ConsultationForm;
  const later = (id: string, extra: Partial<Appointment>) =>
    ({ ...visit, id, completedAt: null, followUpForFormId: null, ...extra }) as Appointment;
  const open = (appointments: Appointment[]) =>
    appointmentFollowUps([form], appointments).map((row) => row.id);

  const routine = later("a-routine", { startsOn: "2026-12-10", createdAt: "2026-11-02T14:00:00.000Z" });
  assert.deepEqual(open([visit, routine]), ["f-1"], "an unrelated routine visit leaves the follow-up open");
  // Even one on the follow-up date itself, unless staff link it.
  const sameDay = later("a-same-day", { startsOn: "2027-02-01", createdAt: "2026-11-03T14:00:00.000Z" });
  assert.deepEqual(open([visit, routine, sameDay]), ["f-1"], "a same-consultant visit is not a booking by itself");
  // The routine visit is offered for linking, but offering it changes nothing.
  assert.deepEqual(
    followUpBookingChoices(appointmentFollowUps([form], [visit])[0], [visit, routine, sameDay]).map((row) => row.id),
    ["a-routine", "a-same-day"],
  );

  // A booking linked to the form closes it.
  const booking = later("a-booking", { startsOn: "2027-02-01", createdAt: "2026-11-03T14:00:00.000Z", followUpForFormId: "f-1" });
  assert.deepEqual(open([visit, routine, booking]), [], "a booking linked to the follow-up closes it");
  const [booked] = appointmentFollowUps([form], [visit, routine, booking], { includeBooked: true });
  assert.equal(booked.bookedAppointmentId, "a-booking");

  // Soft-deleting that booking reopens it; linking a new booking closes it again.
  const removed = { ...booking, deletedAt: "2026-11-10T09:00:00.000Z" };
  assert.deepEqual(open([visit, routine, removed]), ["f-1"], "a removed booking reopens it");
  const rebooked = later("a-rebooked", { startsOn: "2027-02-08", createdAt: "2026-11-11T09:00:00.000Z", followUpForFormId: "f-1" });
  assert.deepEqual(open([visit, routine, removed, rebooked]), [], "a relinked booking closes it again");

  // A link that names another form, sits on another Individual, or is the
  // visit itself never closes it.
  assert.deepEqual(open([visit, later("a-x", { followUpForFormId: "f-other" })]), ["f-1"]);
  assert.deepEqual(open([visit, later("a-y", { individualId: "individual-2", followUpForFormId: "f-1" })]), ["f-1"]);
  assert.deepEqual(open([{ ...visit, followUpForFormId: "f-1" }]), ["f-1"]);
});

// ---- Hosted: the same path against an in-memory Supabase double ----

type Row = Record<string, unknown>;
const AGENCY = "agency-1";
const INDIVIDUAL = "individual-1";
const MAX_ROWS = 1000;

function fakeSupabase() {
  const tables: Record<string, Row[]> = {
    appointments: [
      {
        id: "appt-1",
        agency_id: AGENCY,
        individual_id: INDIVIDUAL,
        starts_on: "2026-11-20",
        start_time: "09:00:00",
        end_time: "10:00:00",
        timezone: "America/Chicago",
        consultant: "Neurology clinic",
        specialty: "Neurology",
        reason: "Seizure check",
        deleted_at: null,
        completed_at: null,
      },
    ],
    appointment_consultations: [],
    audit_events: [],
  };
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row = {};
    let page: [number, number] = [0, MAX_ROWS - 1];
    const run = () => {
      const rows = (tables[table] ??= []);
      if (op === "insert") {
        const row = { id: `${table}-${rows.length + 1}`, ...patch };
        rows.push(row);
        return { data: [{ ...row }], error: null };
      }
      const hit = rows.filter((row) => filters.every((match) => match(row)));
      if (op === "update") hit.forEach((row) => Object.assign(row, patch));
      // Like the hosted database: never more than MAX_ROWS, without saying so.
      const [first, last] = page;
      const cut = hit.slice(first, Math.min(last + 1, first + MAX_ROWS));
      return { data: cut.map((row) => ({ ...row })), error: null, count: hit.length };
    };
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq(key: string, value: unknown) {
        filters.push((row) => row[key] === value);
        return builder;
      },
      in(key: string, values: unknown[]) {
        filters.push((row) => values.includes(row[key]));
        return builder;
      },
      not(key: string, operator: string, value: unknown) {
        assert.equal(operator, "is");
        filters.push((row) => row[key] !== value && row[key] !== undefined);
        return builder;
      },
      order: () => builder,
      range(first: number, last: number) {
        page = [first, last];
        return builder;
      },
      insert(values: Row) {
        op = "insert";
        patch = values;
        return builder;
      },
      update(values: Row) {
        op = "update";
        patch = values;
        return builder;
      },
      async single() {
        const result = run();
        return { data: result.data[0] ?? null, error: result.data[0] ? null : { message: "not found" } };
      },
      async maybeSingle() {
        return { data: run().data[0] ?? null, error: null };
      },
      then(resolve: (value: unknown) => void, reject: (reason: unknown) => void) {
        try {
          resolve(run());
        } catch (err) {
          reject(err);
        }
      },
    };
    return builder;
  };
  // effective_rules: no agency overrides, so the catalog defaults apply.
  const rpc = async () => ({ data: [], error: null });
  return { client: { from, rpc } as unknown as SupabaseClient, tables };
}

test("hosted: a follow-up saved on the consultation form reaches the timeline and the chart", async () => {
  const fake = fakeSupabase();
  const api = new HostedApi(fake.client);
  const internals = api as unknown as {
    requireSession(): Promise<SessionUser>;
    individualRecord(id: string): Promise<unknown>;
  };
  internals.requireSession = async () =>
    ({ userId: "user-nurse", agencyId: AGENCY, roleKey: "nurse", fullName: "A nurse" }) as SessionUser;
  internals.individualRecord = async () => ({ id: INDIVIDUAL, agencyId: AGENCY, fullName: "Individual A" });
  const followUpOn = addDaysIso(todayIso(), 30);

  await api.saveConsultationForm(signedWithFollowUp("appt-1", followUpOn));
  assert.equal(fake.tables.appointment_consultations[0].follow_up_date, followUpOn);

  const onChart = await api.listAppointmentFollowUps(INDIVIDUAL);
  assert.equal(onChart.length, 1, "the hosted chart lists the follow-up");
  assert.equal(onChart[0].appointmentId, "appt-1");
  assert.equal(onChart[0].followUpOn, followUpOn);
  assert.equal(onChart[0].consultant, "Neurology clinic");
  assert.equal(onChart[0].visitOn, "2026-11-20");

  const timeline = buildTimeline(
    timelineFacts(await api.listAppointmentFollowUps(), [{ id: INDIVIDUAL, name: "Individual A", site: "House A" }]),
  );
  const item = timeline.find((row) => row.kind === "appointment-follow-up");
  assert.ok(item, "the hosted follow-up is on the deadline timeline");
  assert.equal(item.dueOn, followUpOn);
  assert.equal(item.siteName, "House A");
});

test("hosted: a booking past the first 1,000 appointments still closes the follow-up", async () => {
  const fake = fakeSupabase();
  const api = new HostedApi(fake.client);
  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "user-nurse", agencyId: AGENCY, roleKey: "nurse", fullName: "A nurse" }) as SessionUser;
  fake.tables.appointment_consultations.push({
    id: "form-1", agency_id: AGENCY, individual_id: INDIVIDUAL, appointment_id: "appt-1",
    status: "signed", follow_up_required: true, follow_up_date: "2027-02-20",
    signed_at: "2026-11-20T18:00:00.000Z",
  });
  const visit = fake.tables.appointments[0];
  for (let n = 0; n < MAX_ROWS; n += 1) {
    fake.tables.appointments.push({ ...visit, id: `past-${n}`, starts_on: "2026-01-05" });
  }
  assert.equal((await api.listAppointmentFollowUps()).length, 1, "open until it is booked");
  // Unlinked visits with the same consultant past the first page never close it.
  fake.tables.appointments.push({ ...visit, id: "routine", starts_on: "2026-12-10" });
  assert.equal((await api.listAppointmentFollowUps()).length, 1, "an unlinked visit leaves it open");
  fake.tables.appointments.push({
    ...visit, id: "booked", starts_on: "2027-02-20", created_at: "2026-11-21T09:00:00.000Z",
    follow_up_for_form_id: "form-1",
  });
  assert.deepEqual(await api.listAppointmentFollowUps(), []);
  const [booked] = await api.listAppointmentFollowUps(INDIVIDUAL, { includeBooked: true });
  assert.equal(booked.bookedAppointmentId, "booked", "the linked row past 1,000 is the booking");
});

test("hosted: the follow-up link round-trips through create, edit and read", async () => {
  const fake = fakeSupabase();
  const api = new HostedApi(fake.client);
  const internals = api as unknown as {
    requireSession(): Promise<SessionUser>;
    individualRecord(id: string): Promise<unknown>;
  };
  internals.requireSession = async () =>
    ({ userId: "user-nurse", agencyId: AGENCY, roleKey: "nurse", fullName: "A nurse" }) as SessionUser;
  internals.individualRecord = async () => ({ id: INDIVIDUAL, agencyId: AGENCY, fullName: "Individual A" });
  const form = await api.saveConsultationForm(signedWithFollowUp("appt-1", "2027-02-20"));
  assert.equal((await api.listAppointmentFollowUps(INDIVIDUAL)).length, 1);

  const draft = {
    startsOn: "2027-02-20", startTime: "09:00", endTime: "10:00",
    timezone: "America/Chicago", consultant: "Neurology clinic",
  };
  // An ordinary visit sends no link column at all.
  const { id: routineId } = await api.createAppointment({ individualId: INDIVIDUAL, ...draft, startsOn: "2026-12-10" });
  const routineRow = fake.tables.appointments.find((row) => row.id === routineId)!;
  assert.equal("follow_up_for_form_id" in routineRow, false);

  const { id } = await api.createAppointment({ individualId: INDIVIDUAL, ...draft, followUpForFormId: form.id });
  const row = fake.tables.appointments.find((item) => item.id === id)!;
  assert.equal(row.follow_up_for_form_id, form.id, "insert writes follow_up_for_form_id");
  const read = (await api.listAppointments(INDIVIDUAL)).find((item) => item.id === id)!;
  assert.equal(read.followUpForFormId, form.id, "the mapper reads it back");
  assert.equal((await api.listAppointments(INDIVIDUAL)).find((item) => item.id === routineId)!.followUpForFormId, null);
  assert.deepEqual(await api.listAppointmentFollowUps(INDIVIDUAL), [], "the linked booking closes it");

  // An edit that leaves the link out (or repeats it) does not send it.
  const patches: Record<string, unknown>[] = [];
  const from = fake.client.from.bind(fake.client);
  (fake.client as unknown as { from: typeof from }).from = (table: string) => {
    const builder = from(table) as unknown as Record<string, (...args: unknown[]) => unknown>;
    const update = builder.update;
    builder.update = (values: unknown) => {
      if (table === "appointments") patches.push(values as Record<string, unknown>);
      return update(values);
    };
    return builder as never;
  };
  await api.updateAppointment(id, { ...draft, reason: "Bring the lab slip" });
  await api.updateAppointment(id, { ...draft, followUpForFormId: form.id });
  assert.equal(patches.length, 2);
  assert.ok(patches.every((patch) => !("follow_up_for_form_id" in patch)), "unchanged link is never sent");
  assert.equal(row.follow_up_for_form_id, form.id);

  // Clearing it reopens the follow-up; relinking closes it again.
  await api.updateAppointment(id, { ...draft, followUpForFormId: null });
  assert.equal(row.follow_up_for_form_id, null);
  assert.equal((await api.listAppointmentFollowUps(INDIVIDUAL)).length, 1, "unlinked: open again");
  await api.updateAppointment(routineId, { ...draft, startsOn: "2026-12-10", followUpForFormId: form.id });
  assert.deepEqual(await api.listAppointmentFollowUps(INDIVIDUAL), [], "relinked: closed again");
});

test("migration: appointments carry an explicit, checked link to the follow-up's form", () => {
  const sql = readFileSync(
    new URL("../../supabase/migrations/20261229090000_appointment_follow_up_link.sql", import.meta.url),
    "utf8",
  );
  assert.match(
    sql,
    /add column if not exists follow_up_for_form_id uuid\s+references public\.appointment_consultations \(id\) on delete set null/,
  );
  assert.match(sql, /create index if not exists appointments_follow_up_for_form_idx/);
  // Same agency, same Individual, a form that asks for a follow-up, not the visit's own.
  assert.match(sql, /v_form\.agency_id is distinct from new\.agency_id/);
  assert.match(sql, /v_form\.individual_id is distinct from new\.individual_id/);
  assert.match(sql, /v_form\.follow_up_required is not true/);
  assert.match(sql, /v_form\.appointment_id = new\.id/);
  // Only scheduling roles may set or clear it (not a DSP completing the visit).
  assert.match(sql, /'\{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,nurse\}'/);
  assert.match(
    sql,
    /create trigger appointments_follow_up_link\s+before insert or update of follow_up_for_form_id on public\.appointments/,
  );
  assert.match(sql, /revoke all on function private\.appointment_follow_up_link\(\) from public, anon, authenticated/);
  // No new policy or grant: the existing row policies already cover the column.
  assert.doesNotMatch(sql, /create policy|grant /i);
});

test("the chart never shows an unread follow-up list as empty", () => {
  const empty = /No follow-ups waiting to be booked/;
  assert.match(renderHealthCard([], []), empty);
  assert.doesNotMatch(renderHealthCard([], "loading"), empty);
  const failed = renderHealthCard([], "failed");
  assert.doesNotMatch(failed, empty);
  assert.match(failed, /Follow-ups could not be loaded/);
});
