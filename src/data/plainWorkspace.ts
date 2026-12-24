import type { WorkspaceView } from "./localApi";
import { plainText } from "./plainText";

/**
 * T728: every screen reads people from the one workspace, so their names are
 * made plain once, here, instead of at each of the hundred places that print
 * one. Names stay matched to each other (a requirement still finds its
 * person by name) because every copy is cleaned the same way.
 *
 * Display only. The stored row is untouched: signatures and seals are built
 * from it on the server side of the api, and the profile keeps the name as
 * typed so whoever edits it sees, and can correct, what is on file.
 */
export function plainWorkspace(view: WorkspaceView): WorkspaceView {
  const named = <T extends { name: string }>(row: T): T => ({ ...row, name: plainText(row.name) });
  const stack = <T extends { individualName: string }>(row: T): T => ({
    ...row,
    individualName: plainText(row.individualName),
  });
  return {
    ...view,
    individuals: view.individuals.map(named),
    dischargedIndividuals: view.dischargedIndividuals?.map(named),
    planStacks: view.planStacks.map(stack),
    dischargedPlanStacks: view.dischargedPlanStacks?.map(stack),
    requirements: view.requirements.map((row) => ({ ...row, person: plainText(row.person) })),
    plans: view.plans.map((row) => ({ ...row, person: plainText(row.person) })),
    activity: view.activity.map((row) => ({
      ...row,
      text: plainText(row.text),
      detail: plainText(row.detail),
    })),
  };
}
