/**
 * T690 — gathers one Individual's month and makes the clinician packet. The
 * chart and the Report Library both come through here, so the two can never
 * print different packets.
 */
import { canReadWholeGerListAt } from "../../data/ger";
import { canViewHealthTrack } from "../../data/healthTrack";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import { buildMarMonth, monthDays, type MarMonth } from "../../data/marMonth";
import { centralTodayIso } from "../../data/menuRecords";
import { buildMonthlyPacket, monthlyPacketProblem } from "../../data/monthlyPacket";
import { imageDataUrlForPdf } from "../../data/pdfImage";
import { canViewMedicationOrders, hasPermission } from "../../data/permissions";
import { emptyProfile } from "../../data/planStack";
import { DEFAULT_OPERATING_RULES, operatingRulesFrom } from "../../data/rules";
import { createRulesStore } from "../../data/rulesStore";
import type { IndividualRecord, PrnDoseLog, SessionUser } from "../../data/types";
import { buildMonthlyPacketPdf, monthlyPacketFileName } from "../../pdf/monthlyPacketPdf";
import { centralNowHhmm } from "../mobile/mar";

/** One hosted read returns at most this many rows, newest first, and does not say when it stopped short. */
const READ_LIMIT = 1000;

/** null when the read may have stopped before it reached the start of the month. */
export function reachesBackTo<T>(rows: T[], from: string, dayOf: (row: T) => string): T[] | null {
  if (rows.length < READ_LIMIT) return rows;
  return rows.some((row) => dayOf(row) < from) ? rows : null;
}

export async function loadMonthlyPacket({ api, session, workspace, individualId, month }: {
  api: ComplyraApi;
  session: SessionUser;
  workspace: WorkspaceView;
  individualId: string;
  /** "YYYY-MM". */
  month: string;
}): Promise<{ name: string; blob: Blob }> {
  const today = centralTodayIso();
  const problem = monthlyPacketProblem(month, today);
  if (problem) throw new Error(problem);
  const byId = (row: { id: string }) => row.id === individualId;
  const person = workspace.individuals.find(byId) ?? workspace.dischargedIndividuals?.find(byId);
  const stacks = [...workspace.planStacks, ...(workspace.dischargedPlanStacks ?? [])];
  const stack = stacks.find((row) => row.individualId === individualId);
  if (!person || !stack) throw new Error("That Individual's chart is not loaded. Reload the page and try again.");
  const days = monthDays(month);
  const [from, to] = [days[0], days[days.length - 1]];
  const orNull = <T,>(read: Promise<T>): Promise<T | null> => read.catch(() => null);
  // Without this permission the database hides the person's rows and some reads answer with an empty list,
  // which would print as "none". So nothing is asked for, and every part says it could not be read.
  const canViewPerson = hasPermission(session, "individuals.view");
  const readPerson = <T,>(read: () => Promise<T>): Promise<T | null> => (canViewPerson ? orNull(read()) : Promise.resolve(null));

  const [inventory, marks, prnLogs, orders, isp, health, events, appointments, windowAfterMinutes, photoDataUrl, logoDataUrl] = await Promise.all([
    readPerson(() => api.getMedInventory(individualId)),
    // Reads given these dates return every row or fail (readAllRows). PRN doses are read newest first, so they are checked here.
    readPerson(() => api.getMedDoseMarksInRange(individualId, from, to)),
    readPerson(() => api.listPrnDoses(individualId).then((rows) => reachesBackTo(rows, from, (row) => row.givenOn))),
    canViewMedicationOrders(session.roleKey) ? readPerson(() => api.listMedicationOrders(individualId)) : Promise.resolve("hidden" as const),
    readPerson(() => api.getIspData(individualId, { from, to })),
    // These two also answer with an empty or shortened list for some seats, so the same rules are asked first.
    canViewHealthTrack(session) ? readPerson(() => api.listHealthTrackEntries({ individualId, range: { from, to } })) : null,
    // Event reports stay with the home they were filed at, so they are asked for by person, not by home.
    canReadWholeGerListAt(session, person.siteId) ? readPerson(() => api.listGerReportsAbout({ siteId: person.siteId, individualId, from, to })) : null,
    readPerson(() => api.listAppointments(individualId)),
    medWindow(session),
    imageDataUrlForPdf(person.photoUrl),
    imageDataUrlForPdf(workspace.branding.logoUrl),
  ]);

  const orderRows = Array.isArray(orders) ? orders : [];
  const [hours, minutes] = centralNowHhmm().split(":").map(Number);
  // Every piece of the MAR must have been read, or its counts would be wrong.
  const mar: MarMonth | null = inventory && marks && prnLogs && orders
    ? buildMarMonth({ month, inventory, marks, prnLogs, orders: orderRows, todayIso: today, nowMinutes: hours * 60 + minutes, windowAfterMinutes })
    : null;
  const medicineNames = new Map([
    ...orderRows.flatMap((order) => (order.medicationId ? [[order.medicationId, order.medicationName] as const] : [])),
    ...(inventory ?? []).map((row) => [row.medicationId, row.medicationName] as const),
  ]);

  const packet = buildMonthlyPacket({
    month,
    today,
    individualId,
    name: person.name,
    dateOfBirth: person.dateOfBirth,
    siteName: person.site,
    agencyName: session.agencyName,
    preparedBy: session.fullName,
    others: stacks.flatMap((row) => (row.profile && row.individualId !== individualId ? [row.profile] : [])),
    profile: stack.profile ?? person.profile ?? emptyProfile({ id: person.id, fullName: person.name } as IndividualRecord),
    mar,
    prnDoses: prnLogs?.map((dose: PrnDoseLog) => ({ ...dose, medicationName: medicineNames.get(dose.medicationId) ?? "Medicine no longer on the MAR" })) ?? null,
    orders,
    health,
    appointments,
    events,
    notes: isp?.notes ?? null,
    levelLabels: Object.fromEntries((isp?.scoringMethods ?? []).flatMap((method) => method.levels.map((level) => [level.id, level.caption || level.shortLabel]))),
  });
  const doc = buildMonthlyPacketPdf({
    packet,
    brand: { agencyIdentity: session.agencyIdentity, logoDataUrl },
    photoDataUrl,
    generatedAt: new Date().toISOString(),
  });
  return { name: monthlyPacketFileName(packet.rosterName, month), blob: doc.output("blob") };
}

/** The agency's dose window, as the MAR itself uses it; the platform default when it cannot be read. */
async function medWindow(session: SessionUser): Promise<number> {
  try {
    const store = createRulesStore({
      userId: session.userId, fullName: session.fullName, isOperator: Boolean(session.platformAdmin),
      adminOfAgencyId: session.roleKey === "administrator" ? session.agencyId : null, memberOfAgencyIds: [session.agencyId],
    });
    return operatingRulesFrom(await store.effectiveRules(session.agencyId)).medWindowAfterMinutes;
  } catch {
    return DEFAULT_OPERATING_RULES.medWindowAfterMinutes;
  }
}
