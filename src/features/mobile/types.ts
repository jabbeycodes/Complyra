import type { WorkspaceView } from "../../data/localApi";
import type { PersonalWorkItem } from "../../data/dashboard";
import type { SessionUser } from "../../data/types";
import type { ChartPerson } from "../../navigation/routes";

/** The workspace Individual row the shell passes around (id + profile). */
export type WorkspaceIndividual = WorkspaceView["individuals"][number];

/** Deep-link callbacks into the existing desktop surfaces. */
export interface MobileNav {
  openPage: (page: string) => void;
  /** Opens an Individual's chart; `sectionId` deep-links to a chart
   * section (e.g. the medication board) instead of the chart top. */
  openPersonChart: (person: ChartPerson, sectionId?: string) => void;
  /** T837: opens one of the signed-in person's tasks where it is finished.
   *  `fromTasks`: opened from My Tasks, so the navigation keeps Tasks marked. */
  openTask: (item: PersonalWorkItem, fromTasks?: boolean) => void;
  openSite: (siteId: string) => void;
  /** Opens the controlled count of one home. */
  openControlledCounts?: (siteId: string) => void;
  /** T663: opens one event report (GER) from its notice. */
  openEventReport?: (reportId: string) => void;
  /** Opens one requirement's detail (the desktop drawer) — the phone
   *  Home's Open priorities rows. Optional: hosts without it show no rows. */
  openRequirement?: (requirementId: string) => void;
  /** Opens the Employee Hub with the My Compliance tab selected. */
  openMyCompliance?: () => void;
  /** Opens the Employee Hub with the named tab selected (e.g.
   *  "payroll" from the phone hub's HR doors). */
  openHubTab?: (tab: string) => void;
}

export type { SessionUser };
