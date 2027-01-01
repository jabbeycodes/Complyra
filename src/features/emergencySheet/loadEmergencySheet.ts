/**
 * T689 — gathers one Individual's emergency sheet and makes the PDF. The
 * chart and the Report Library both come through here, so the two can never
 * print different sheets.
 */
import { todayIso } from "../../data/chart";
import { buildEmergencySheet, type EmergencySheetFacts } from "../../data/emergencySheet";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import { imageDataUrlForPdf } from "../../data/pdfImage";
import { canViewMedicationOrders } from "../../data/permissions";
import { emptyProfile, type PlanStackView } from "../../data/planStack";
import { agencyStateCode, siteLocationFields, siteLocationFrom } from "../../data/siteAddress";
import type { IndividualRecord, MedicationOrder, SessionUser } from "../../data/types";
import { buildEmergencySheetPdf, emergencySheetFileName } from "../../pdf/emergencySheetPdf";

const HOUSE_TEAM_ROLES = ["house_manager", "program_manager"];

/** The order's own words: dose, route, schedule and times, without repeats. */
export function orderDirections(order: Pick<MedicationOrder, "dose" | "route" | "schedule" | "scheduleTimes"> | undefined): string {
  if (!order) return "";
  const times = order.scheduleTimes.join(", ");
  return [order.dose, order.route, order.schedule, times && !order.schedule.includes(times) ? `at ${times}` : ""]
    .map((part) => part.trim()).filter(Boolean).join(", ");
}

/** What the sheet needs from outside the cover page, so the screen and the paper name the same gaps. */
export function emergencySheetFacts(
  person: { dateOfBirth: string; photoUrl?: string | null },
  stack: Pick<PlanStackView, "required" | "checked" | "medications">,
): EmergencySheetFacts {
  return {
    dateOfBirth: person.dateOfBirth,
    photo: person.photoUrl ? "on_file" : "missing",
    protocols: [...stack.required, ...stack.checked]
      .filter((view) => view.item.kind === "protocol" && !view.item.discontinuedAt)
      .map((view) => view.item.title),
    medicineCount: stack.medications.length,
  };
}

/** One Individual's sheet details from the loaded workspace; null when their chart is not in it. */
export function emergencySheetSource(workspace: WorkspaceView, individualId: string) {
  const byId = (row: { id: string }) => row.id === individualId;
  const person = workspace.individuals.find(byId) ?? workspace.dischargedIndividuals?.find(byId);
  const stack = [...workspace.planStacks, ...(workspace.dischargedPlanStacks ?? [])].find((row) => row.individualId === individualId);
  if (!person || !stack) return null;
  return {
    person,
    stack,
    profile: stack.profile ?? person.profile ?? emptyProfile({ id: person.id, fullName: person.name } as IndividualRecord),
    facts: emergencySheetFacts(person, stack),
  };
}

export async function loadEmergencySheet({ api, session, workspace, individualId }: {
  api: ComplyraApi;
  session: SessionUser;
  workspace: WorkspaceView;
  individualId: string;
}): Promise<{ name: string; blob: Blob }> {
  const source = emergencySheetSource(workspace, individualId);
  if (!source) throw new Error("That Individual's chart is not loaded. Reload the page and try again.");
  const { person, stack, profile, facts } = source;
  const today = todayIso();
  const site = workspace.sites.find((row) => row.id === person.siteId);

  const [behaviorPlan, orders, photoDataUrl, logoDataUrl] = await Promise.all([
    // A failed read is printed as a failed read, never as "no plan".
    api.getBehaviorPlan(individualId).catch(() => "unavailable" as const),
    // Without the orders the sheet still lists every medicine and points to the MAR for doses.
    canViewMedicationOrders(session.roleKey)
      ? api.listMedicationOrders(individualId).catch(() => [] as MedicationOrder[])
      : Promise.resolve([] as MedicationOrder[]),
    imageDataUrlForPdf(person.photoUrl),
    imageDataUrlForPdf(workspace.branding.logoUrl),
  ]);
  // A home named by its own address is written once.
  const home = site ? siteLocationFields(siteLocationFrom(site, agencyStateCode(null, session.agencyCode))) : { name: person.site };
  const activeOrders = orders.filter((order) => order.status === "active");

  const sheet = buildEmergencySheet({
    name: person.name,
    dateOfBirth: person.dateOfBirth,
    siteName: home.name,
    siteAddress: home.address ?? "",
    profile,
    photo: facts.photo === "on_file" && !photoDataUrl ? "unreadable" : facts.photo,
    medications: stack.medications.map((med) => ({
      name: med.name,
      strength: med.strength,
      kind: med.kind,
      directions: orderDirections(activeOrders.find((order) => order.medicationId === med.id || order.id === med.sourceOrderId)),
    })),
    protocols: facts.protocols,
    behaviorPlan,
    houseTeam: workspace.staff
      .filter((member) => HOUSE_TEAM_ROLES.includes(member.roleKey) && member.siteId === person.siteId
        && (!member.expiresOn || member.expiresOn >= today))
      .map((member) => ({ name: member.name, role: member.role })),
    today,
  });
  const generatedAt = new Date().toISOString();
  const doc = buildEmergencySheetPdf({
    sheet,
    brand: { agencyName: session.agencyName, agencyIdentity: session.agencyIdentity, logoDataUrl },
    photoDataUrl,
    preparedBy: session.fullName,
    generatedAt,
  });
  return { name: emergencySheetFileName(person.name, generatedAt), blob: doc.output("blob") };
}
