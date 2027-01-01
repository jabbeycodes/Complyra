/** T690: what the clinician monthly packet says, and what it refuses to guess. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMonthlyPacket, monthlyPacketProblem, type MonthlyPacketInput } from "./monthlyPacket";
import { buildMarMonth } from "./marMonth";
import { emptyProfile } from "./planStack";
import type { IndividualRecord, MedDoseMark, MedInventoryView, MedicationOrder, PrnDoseLog } from "./types";
import type { Appointment } from "./appointments";
import type { GerReport } from "./ger";
import type { HealthTrackEntry } from "./healthTrack";
import type { ShiftNoteView } from "./shiftNotes";

const med = { medicationId: "m1", medicationName: "Medicine A", strength: "5 mg", kind: "scheduled", doseTimes: ["08:00"], doseExceptions: [], deliveries: [], firstDoseDate: "2026-11-01" } as unknown as MedInventoryView;
const mark = (day: string, status: string) => ({ id: day, medicationId: "m1", doseDate: day, doseTime: "08:00", status, markedByName: "Test Staff" }) as unknown as MedDoseMark;
const mar = (marks: MedDoseMark[], today = "2026-12-01") => buildMarMonth({ month: "2026-11", inventory: [med], marks, prnLogs: [], todayIso: today, nowMinutes: 600, windowAfterMinutes: 60 });

const input = (over: Partial<MonthlyPacketInput> = {}): MonthlyPacketInput => ({
  month: "2026-11", today: "2026-12-05", individualId: "i1", name: "Sample Person", dateOfBirth: "1980-02-03", siteName: "Sample Home", agencyName: "Sample Agency", preparedBy: "Test Preparer",
  profile: emptyProfile({ id: "i1", fullName: "Sample Person" } as IndividualRecord),
  mar: mar([]), prnDoses: [], orders: [], health: [], appointments: [], events: [], notes: [], levelLabels: {}, ...over,
});
const glance = (packet: ReturnType<typeof buildMonthlyPacket>, label: string) => packet.glance.find((row) => row.label === label)?.value;

test("doses are counted by what happened; a dose with no record is never called missed or given", () => {
  const packet = buildMonthlyPacket(input({ mar: mar([mark("2026-11-01", "given"), mark("2026-11-02", "refused")]) }));
  assert.equal(glance(packet, "Scheduled doses given"), "1 of 30");
  assert.equal(glance(packet, "Doses not given"), "1 (1 refused)");
  assert.equal(glance(packet, "Doses with no record"), "28");
  assert.equal(packet.missedDoses.state, "listed");
  const rows = packet.missedDoses.rows.map((row) => row.join(" | "));
  assert.ok(rows.some((row) => row.startsWith("2026-11-02 | Medicine A 5 mg") && row.includes("Refused")));
  assert.ok(rows.some((row) => row.includes("Nov 3 to Nov 30") && row.includes("No record")), rows.join("\n"));
});

test("a part that could not be read says so, and is never printed as none", () => {
  const packet = buildMonthlyPacket(input({ mar: null, prnDoses: null, health: null, appointments: null, events: null, notes: null, orders: null }));
  for (const part of [packet.medicines, packet.missedDoses, packet.prn, packet.orderChanges, packet.health, packet.events, packet.notes, packet.goals, packet.appointments, packet.upcoming]) {
    assert.equal(part.state, "unavailable", part.title);
  }
  assert.equal(glance(packet, "Scheduled doses given"), "Could not be read");
  assert.equal(glance(packet, "Event reports"), "Could not be read");
  assert.equal(glance(packet, "Appointments"), "Could not be read");
});

test("an empty part says nothing was recorded", () => {
  const packet = buildMonthlyPacket(input());
  assert.equal(packet.events.state, "empty");
  assert.match(packet.events.empty, /No event reports/);
  assert.equal(packet.appointments.state, "empty");
});

test("only this month and this person reach the packet", () => {
  const event = (over: Partial<GerReport>) => ({ id: "e", individualId: "i1", linkedIndividualIds: [], eventDate: "2026-11-10", eventTime: "09:00", eventType: "Fall", severity: "Low", status: "submitted", resolutionStatus: "unaddressed", description: "Names another person", ...over }) as unknown as GerReport;
  const packet = buildMonthlyPacket(input({
    events: [event({}), event({ individualId: "i2" }), event({ individualId: "i2", linkedIndividualIds: ["i1"], eventDate: "2026-11-12" }), event({ eventDate: "2026-10-31" }), event({ status: "draft" })],
    prnDoses: [
      { medicationId: "p", medicationName: "Medicine P", givenOn: "2026-11-05", givenAt: "2026-11-05T15:00:00Z", reason: "Headache", followUp: "Better in an hour", givenByName: "Test Staff" },
      { medicationId: "p", medicationName: "Medicine P", givenOn: "2026-12-01", givenAt: "2026-12-01T15:00:00Z", reason: "Later", followUp: null, givenByName: "Test Staff" },
    ] as unknown as MonthlyPacketInput["prnDoses"],
  }));
  assert.deepEqual(packet.events.rows.map((row) => row[0]), ["2026-11-10", "2026-11-12"]);
  // A report can name other people, so its story stays in the chart.
  assert.ok(!JSON.stringify(packet).includes("Names another person"));
  assert.equal(packet.prn.rows.length, 1);
  assert.ok(packet.prn.rows[0].join(" ").includes("Better in an hour"));
});

test("#100: a recorded PRN result is printed, never \"Not recorded\"", () => {
  const dose = { medicationId: "p", medicationName: "Medicine P", givenOn: "2026-11-05", givenAt: "2026-11-05T15:00:00Z", reason: "Headache", followUp: null, givenByName: "Test Staff" };
  const packet = buildMonthlyPacket(input({
    prnDoses: [{ ...dose, result: "Headache gone" }, { ...dose, givenOn: "2026-11-06" }] as unknown as MonthlyPacketInput["prnDoses"],
  }));
  assert.equal(packet.prn.rows[0][3], "Headache gone");
  assert.equal(packet.prn.rows[1][3], "Not recorded");
});

test("appointments in the month are listed with what came of them, and the next ones are shown", () => {
  const visit = (startsOn: string, over: Partial<Appointment> = {}) => ({ id: startsOn, startsOn, startTime: "10:00", consultant: "Test Doctor", specialty: "Neurology", reason: "Check up", visitComments: "", completedAt: null, deletedAt: null, ...over }) as unknown as Appointment;
  const packet = buildMonthlyPacket(input({ appointments: [
    visit("2026-12-20"), visit("2026-11-20", { completedAt: "2026-11-20T18:00:00Z", visitComments: "No changes" }), visit("2026-11-25"), visit("2026-11-26", { deletedAt: "2026-11-01T00:00:00Z" }), visit("2027-06-01"),
  ] }));
  assert.deepEqual(packet.appointments.rows.map((row) => row[0]), ["2026-11-20", "2026-11-25"]);
  assert.ok(packet.appointments.rows[0].join(" ").includes("No changes"));
  assert.ok(packet.appointments.rows[1].join(" ").includes("Not marked complete"));
  assert.deepEqual(packet.upcoming.rows.map((row) => row[0]), ["2026-12-20"]);
});

test("T845: a visit completed before its date is printed with that said, not as a plain outcome", () => {
  const visit = (startsOn: string, completedAt: string, visitComments: string) => ({ id: startsOn, startsOn, startTime: "10:00", timezone: "America/Chicago", consultant: "Test Doctor", specialty: "", reason: "", visitComments, completedAt, deletedAt: null }) as unknown as Appointment;
  const packet = buildMonthlyPacket(input({ appointments: [
    visit("2026-11-12", "2026-11-02T18:00:00Z", ""), visit("2026-11-14", "2026-11-02T18:00:00Z", "No changes"), visit("2026-11-16", "2026-11-16T18:00:00Z", "All well"),
  ] }));
  assert.deepEqual(packet.appointments.rows.map((row) => row[3]), [
    "Marked completed before this date. Check the date. No visit notes recorded",
    "Marked completed before this date. Check the date. No changes",
    "All well",
  ]);
});

test("readings that need a look come with a plain reason; meals and fluids are counted, not listed", () => {
  const entry = (kind: string, details: Record<string, string>, over: Partial<HealthTrackEntry> = {}) => ({ id: Math.random().toString(), kind, details, occurredOn: "2026-11-08", title: "", note: "", flaggedAbnormal: false, recordedByName: "Test Staff", ...over }) as unknown as HealthTrackEntry;
  const packet = buildMonthlyPacket(input({ health: [
    entry("vitals", { systolic: "160", diastolic: "95" }), entry("vitals", { systolic: "118", diastolic: "76" }), entry("seizure", { seizureType: "Tonic-clonic", durationMinutes: "2" }),
    entry("intake", { entryType: "meal", mealType: "Lunch", portion: "All" }), entry("intake", { entryType: "meal", mealType: "Dinner", portion: "Refused" }),
  ] }));
  assert.equal(glance(packet, "Seizures"), "1");
  assert.equal(glance(packet, "Health readings to look at"), "3");
  const text = packet.health.rows.map((row) => row.join(" | "));
  assert.ok(text.some((row) => row.includes("BP 160/95") && row.includes("Blood pressure out of range")));
  assert.ok(text.some((row) => row.includes("ate refused") || row.includes("Dinner")), "a refused meal is listed");
  assert.ok(!text.some((row) => row.includes("Lunch")));
  assert.match(packet.healthCounts, /Meals and fluids: 2/);
});

test("a no-activity check is never counted or listed as a seizure", () => {
  const entry = (details: Record<string, string>) => ({ id: Math.random().toString(), kind: "seizure", details, occurredOn: "2026-11-08", title: "", note: "", flaggedAbnormal: false, recordedByName: "Test Staff" }) as unknown as HealthTrackEntry;
  const check = { entryType: "no activity", timeOfDay: "14:00" };
  // A row from before the entry type existed carries none, and is a seizure.
  const packet = buildMonthlyPacket(input({ health: [entry(check), entry(check), entry({ seizureType: "Tonic-clonic" })] }));
  assert.equal(glance(packet, "Seizures"), "1");
  assert.equal(packet.health.rows.length, 1);
  assert.ok(packet.health.rows[0].includes("Tonic-clonic"));
  assert.equal(packet.healthCounts, "Checks with no seizure activity: 2");

  const quiet = buildMonthlyPacket(input({ health: [entry(check)] }));
  assert.equal(glance(quiet, "Seizures"), "0");
  assert.equal(quiet.health.empty, "Only everyday records were written this month.");
});

test("goals add up the scores in the notes", () => {
  const note = (id: string, level: string) => ({ id, noteDate: "2026-11-03", shift: "7a–3p", staffName: "Test Staff", summary: "Good day", scores: [{ taskId: "t1", taskTitle: "Brush teeth", levelId: level, comment: "" }] }) as unknown as ShiftNoteView;
  const packet = buildMonthlyPacket(input({ notes: [note("a", "y"), note("b", "y"), note("c", "n")], levelLabels: { y: "Yes", n: "No" } }));
  assert.deepEqual(packet.goals.rows, [["Brush teeth", "3", "Yes 2, No 1"]]);
  assert.equal(packet.notes.rows.length, 3);
  assert.equal(glance(packet, "Shift notes"), "3");
});

test("orders that started or stopped in the month are listed", () => {
  const order = (over: Partial<MedicationOrder>) => ({ id: "o", medicationName: "Medicine A", dose: "5 mg", route: "Oral", schedule: "Daily", scheduleTimes: [], status: "active", startDate: "2026-11-04", discontinuedAt: null, discontinueReason: "", prescriberName: "Test Doctor", ...over }) as unknown as MedicationOrder;
  const packet = buildMonthlyPacket(input({ orders: [order({}), order({ startDate: "2026-01-01", status: "discontinued", discontinuedAt: "2026-11-15T18:00:00Z", discontinueReason: "Side effects" }), order({ startDate: "2026-09-01" }), order({ status: "draft" })] }));
  assert.deepEqual(packet.orderChanges.rows.map((row) => `${row[0]} ${row[1]}`), ["2026-11-04 Started", "2026-11-15 Stopped"]);
  assert.ok(packet.orderChanges.rows[1].join(" ").includes("Side effects"));
});

test("a month still running says so, and a month that has not come is refused", () => {
  assert.match(buildMonthlyPacket(input({ month: "2026-12", mar: null })).coverage, /through Dec 5.*not finished/i);
  assert.equal(buildMonthlyPacket(input()).coverage, "");
  assert.match(monthlyPacketProblem("2027-01", "2026-12-05"), /has not started/);
  assert.match(monthlyPacketProblem("", "2026-12-05"), /Choose a month/);
  assert.equal(monthlyPacketProblem("2026-12", "2026-12-05"), "");
});

test("identity numbers typed into notes are taken out", () => {
  const packet = buildMonthlyPacket(input({ notes: [{ id: "n", noteDate: "2026-11-03", shift: "", staffName: "Test Staff", summary: "Called about 123-45-6789", scores: [] } as unknown as ShiftNoteView] }));
  assert.ok(!JSON.stringify(packet).includes("123-45-6789"));
});

test("a month with only meals written is not called a month with no health records", () => {
  const meal = { id: "h1", kind: "intake", occurredOn: "2026-11-04", details: {}, note: "", voidedAt: null } as unknown as HealthTrackEntry;
  const packet = buildMonthlyPacket(input({ health: [meal] }));
  assert.equal(packet.healthCounts, "Meals and fluids: 1");
  assert.equal(packet.health.empty, "Only everyday records were written this month.");
  assert.equal(buildMonthlyPacket(input()).health.empty, "No health records were written this month.");
});

test("this person's Medicaid and DMH numbers are taken out of every note", () => {
  const profile = { ...emptyProfile({ id: "i1", fullName: "Sample Person" } as IndividualRecord), medicaidNumber: "MO7788990", dmhId: "DMH-55221" };
  const packet = buildMonthlyPacket(input({
    profile, notes: [{ id: "n1", noteDate: "2026-11-03", shift: "7a", staffName: "Test Staff", summary: "Card MO7788990 shown, file DMH-55221 updated.", scores: [] }] as unknown as ShiftNoteView[],
  }));
  const printed = JSON.stringify(packet);
  assert.ok(!printed.includes("7788990") && !printed.includes("55221"), printed);
  assert.match(packet.notes.rows[0][3], /number removed/);
});

test("names in the heading, the MAR and the lists go through the same cleaner, housemates' numbers included", () => {
  const profile = { ...emptyProfile({ id: "i1", fullName: "Sample Person" } as IndividualRecord), medicaidNumber: "MO7788990", dmhId: "4821" };
  const inventory = [{ ...med, medicationName: "Medicine A (card MO 7788 990)", strength: "5 mg 123 45 6789" }] as MedInventoryView[];
  const packet = buildMonthlyPacket(input({
    profile, others: [{ medicaidNumber: "44332211", dmhId: "990417" }],
    name: "Sample Person 123456789", siteName: "Sample Home DMH 4821", agencyName: "Sample Agency 44332211", preparedBy: "Test Preparer 123-45-6789",
    mar: buildMarMonth({ month: "2026-11", inventory, marks: [], prnLogs: [], todayIso: "2026-12-01", nowMinutes: 600, windowAfterMinutes: 60 }),
    notes: [{ id: "n", noteDate: "2026-11-03", shift: "7a", staffName: "Test Staff", summary: "Rode with a housemate, 4433 2211.", scores: [] }] as unknown as ShiftNoteView[],
  }));
  const printed = JSON.stringify(packet);
  for (const secret of [/7788/, /123 45 6789/, /123456789/, /123-45-6789/, /4821/, /4433/]) assert.doesNotMatch(printed, secret);
  assert.match(packet.mar!.rows[0].medicationName, /^Medicine A \(card \[number removed\]\)$/);
  assert.equal(packet.mar!.rows[0].cells.length, 30, "the grid itself is unchanged");
});
