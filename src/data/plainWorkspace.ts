import type { WorkspaceView } from "./localApi";
import { initials, plainNames, plainText } from "./plainText";

/**
 * T728: every screen reads people from the one workspace, so their names are
 * made plain once, here, instead of at each of the hundred places that print
 * one. Names stay matched to each other (a requirement still finds its
 * person by name) because every copy is cleaned the same way.
 *
 * Staff are cleaned here too: the Employee Hub, Scheduling and the house page
 * all take staff names from this list. Other reads: see plainReads.
 *
 * Display only. The stored row is untouched: signatures and seals are built
 * from it on the server side of the api, and the profile keeps the name as
 * typed so whoever edits it sees, and can correct, what is on file.
 */
export function plainWorkspace(view: WorkspaceView): WorkspaceView {
  // `initials` came from the api as the first letter of every word of the
  // stored name: "E<H" for a tagged one, three letters for three names.
  const person = <T extends { name: string; manager: string; initials: string }>(row: T): T => ({
    ...row,
    name: plainText(row.name),
    manager: plainText(row.manager),
    initials: initials(row.name),
  });
  const stack = <T extends { individualName: string }>(row: T): T => ({
    ...row,
    individualName: plainText(row.individualName),
  });
  return {
    ...view,
    // Not the house name: people and requirements find their house by it.
    sites: view.sites.map((row) => ({
      ...row,
      manager: plainText(row.manager),
      contactName: plainText(row.contactName ?? ""),
    })),
    staff: plainNames(view.staff),
    deactivatedStaff: plainNames(view.deactivatedStaff),
    individuals: view.individuals.map(person),
    dischargedIndividuals: view.dischargedIndividuals?.map((row) => ({
      ...person(row),
      dischargedByName: plainText(row.dischargedByName),
    })),
    planStacks: view.planStacks.map(stack),
    dischargedPlanStacks: view.dischargedPlanStacks?.map(stack),
    requirements: view.requirements.map((row) => ({
      ...row,
      person: plainText(row.person),
      owner: plainText(row.owner),
    })),
    plans: view.plans.map((row) => ({ ...row, person: plainText(row.person) })),
    activity: view.activity.map((row) => ({
      ...row,
      text: plainText(row.text),
      detail: plainText(row.detail),
    })),
  };
}
