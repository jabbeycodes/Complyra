import { formatDateLong } from "../../components";
import type { PersonalWorkItem } from "../../data/dashboard";

/**
 * " · Cedar House" for a task row, or nothing when the task's own detail
 * already names that house ("Cedar House · due 2026-09-15").
 */
export function taskHouseSuffix(item: Pick<PersonalWorkItem, "detail" | "siteName">): string {
  const { detail, siteName } = item;
  if (!siteName || detail.split(" · ").includes(siteName)) return "";
  return ` · ${siteName}`;
}

/** "due today", "was due Sep 1, 2026"; nothing when the detail says it already. */
export function taskDueText(item: PersonalWorkItem, today: string): string {
  if (!item.dueOn || item.detail.includes(`due ${item.dueOn}`)) return "";
  if (item.dueOn === today) return "due today";
  return `${item.dueOn < today ? "was due" : "due"} ${formatDateLong(item.dueOn)}`;
}
