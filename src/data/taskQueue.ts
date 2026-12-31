/**
 * T837: how the "my open tasks" queue (personalQueue) is grouped, and what
 * each task opens. The phone's My Tasks and the desktop "Your work" panel
 * both read these, so they group and open a task the same way.
 *
 * A target only names a place. Every place keeps its own rules about who may
 * see it and who may act there; nothing here grants access.
 */
import type { PersonalWorkItem } from "./dashboard";

export type TaskGroupId = "overdue" | "today" | "upcoming" | "undated" | "review";

export interface TaskGroup {
  id: TaskGroupId;
  label: string;
  items: PersonalWorkItem[];
}

const GROUPS: { id: TaskGroupId; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "undated", label: "No due date" },
  { id: "review", label: "Needs review" },
];

/** The heading a task belongs under. It follows the badge (tone) first. */
function groupOf(item: PersonalWorkItem, today: string): TaskGroupId {
  if (item.tone !== "due") return item.tone;
  if (!item.dueOn) return "undated";
  return item.dueOn > today ? "upcoming" : "today";
}

/** Groups with tasks in them, earliest due first, undated tasks last. */
export function taskGroups(items: readonly PersonalWorkItem[], today: string): TaskGroup[] {
  return GROUPS.map((group) => ({
    ...group,
    items: items
      .filter((item) => groupOf(item, today) === group.id)
      .sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999")),
  })).filter((group) => group.items.length > 0);
}

/** Element id of one document to sign on the chart (AssignedDocsPanel). */
export const taskSectionId = (obligationId: string) => `chart-sign-${obligationId}`;
export const MY_TRAINING_SECTION = "chart-my-training";
export const EQUIPMENT_SECTION = "chart-equipment";
export const SITE_MONTHLY_SECTION = "site-monthly";
export const SITE_REVIEW_SECTION = "site-review";

export type TaskTarget =
  /** The requirement's details, where it is completed or approved. */
  | { to: "requirement"; requirementId: string }
  /** One acknowledgment sheet. */
  | { to: "sheet"; packetId: string; personName: string }
  /** A person's chart, at the card that finishes the task. */
  | { to: "chart"; personName: string; section?: string; monthKey?: string }
  /** A home's monthly checks or its site review. */
  | { to: "site"; siteName: string; section: string; monthKey?: string }
  | { to: "overview" };

export function taskTarget(item: PersonalWorkItem): TaskTarget {
  if (item.requirementId) return { to: "requirement", requirementId: item.requirementId };
  const month = item.monthKey ? { monthKey: item.monthKey } : {};
  if (item.personName) {
    const { personName } = item;
    if (item.packetId) return { to: "sheet", packetId: item.packetId, personName };
    if (item.obligationId) return { to: "chart", personName, section: taskSectionId(item.obligationId) };
    if (item.kind === "training") return { to: "chart", personName, section: MY_TRAINING_SECTION };
    if (item.kind === "monthly") return { to: "chart", personName, section: EQUIPMENT_SECTION, ...month };
    return { to: "chart", personName };
  }
  if (item.siteName) {
    const section = item.kind === "site_review" ? SITE_REVIEW_SECTION : SITE_MONTHLY_SECTION;
    return { to: "site", siteName: item.siteName, section, ...month };
  }
  return { to: "overview" };
}
