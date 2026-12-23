/**
 * T690 — gathers one Individual's month and makes the clinician packet. The
 * chart and the Report Library both come through here, so the two can never
 * print different packets.
 */
import { isAppointmentRemoved } from "../../data/appointments";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import { buildMarMonth, monthDays, type MarMonth } from "../../data/marMonth";
import { centralTodayIso } from "../../data/menuRecords";
import { buildMonthlyPacket, monthlyPacketProblem } from "../../data/monthlyPacket";
import { imageDataUrlForPdf } from "../../data/pdfImage";
import { canViewMedicationOrders } from "../../data/permissions";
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
  const stack = [...workspace.planStacks, ...(workspace.dischargedPlanStacks ?? [])].find((row) => row.individualId === individualId);
  if (!person || !stack) throw new Error("That Individual's chart is not loaded. Reload the page and try again.");
  const days = monthDays(month);
  const [from, to] = [days[0], days[days.length - 1]];
  const orNull = <T,>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

  const [inventory, marks, prnLogs, orders, isp, health, events, windowAfterMinutes, photoDataUrl, logoDataUrl] = await Promise.all([
    orNull(api.getMedInventory(individualId)),
    // About a week at a time, so a chart with many medicines never reaches the row limit.
    orNull(Promise.all([0, 8, 16, 24].map((at) =>
      api.getMedDoseMarksInRange(individualId, days[at], days[Math.min(at + 7, days.length - 1)]))).then((weeks) => weeks.flat())),
    orNull(api.listPrnDoses(individualId).then((rows) => reachesBackTo(rows, from, (row) => row.givenOn))),
    canViewMedicationOrders(session.roleKey) ? orNull(api.listMedicationOrders(individualId)) : Promise.resolve("hidden" as const),
    orNull(api.getIspData(individualId, { from, to })),
    orNull(api.listHealthTrackEntries({ individualId }).then((rows) => reachesBackTo(rows, from, (row) => row.occurredOn))),
    orNull(api.listGerReports({ siteId: person.siteId })),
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
    profile: stack.profile ?? person.profile ?? emptyProfile({ id: person.id, fullName: person.name } as IndividualRecord),
    mar,
    prnDoses: prnLogs?.map((dose: PrnDoseLog) => ({ ...dose, medicationName: medicineNames.get(dose.medicationId) ?? "Medicine no longer on the MAR" })) ?? null,
    orders,
    health,
    appointments: stack.appointments.filter((row) => !isAppointmentRemoved(row)),
    events,
    notes: isp?.notes ?? null,
    levelLabels: Object.fromEntries((isp?.scoringMethods ?? []).flatMap((method) => method.levels.map((level) => [level.id, level.caption || level.shortLabel]))),
  });
  const doc = buildMonthlyPacketPdf({
    packet,
    brand: { agencyName: session.agencyName, agencyIdentity: session.agencyIdentity, logoDataUrl },
    photoDataUrl,
    preparedBy: session.fullName,
    generatedAt: new Date().toISOString(),
  });
  return { name: monthlyPacketFileName(person.name, month), blob: doc.output("blob") };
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
