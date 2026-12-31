/** T660: how the phone's Notifications screen dates, groups and searches. */
import { addIsoDays } from "../coverage/coverageWeek";
import {
  groupNotifications,
  isUnread,
  type UnreadState,
  type NotificationGroup,
  type NotificationRow,
} from "../notifications/notify";
import { centralTodayIso, formatCentralTimeLabeled } from "./mar";

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  weekday: "short",
  month: "short",
  day: "numeric",
});
const dayYearFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Today" / "Yesterday" / "Sat, Dec 19" (with the year when it differs). */
export function noticeDayLabel(createdAt: string, now: Date = new Date()): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return "";
  const day = centralTodayIso(at);
  const today = centralTodayIso(now);
  if (day === today) return "Today";
  if (day === addIsoDays(today, -1)) return "Yesterday";
  return (day.slice(0, 4) === today.slice(0, 4) ? dayFormat : dayYearFormat).format(at);
}

/** "Yesterday, 7:00 PM Central": a bare time read as one still to come. */
export function noticeTimeLabel(createdAt: string, now: Date = new Date()): string {
  const day = noticeDayLabel(createdAt, now);
  return day ? `${day}, ${formatCentralTimeLabeled(createdAt)}` : "";
}

export interface NoticeDay {
  label: string;
  groups: NotificationGroup[];
}

/** The bell's grouped rows (newest first) under one heading per Central day. */
export function noticeDays(rows: NotificationRow[], now: Date = new Date()): NoticeDay[] {
  const days: NoticeDay[] = [];
  for (const group of groupNotifications(rows)) {
    const label = noticeDayLabel(group.head.created_at, now) || "Earlier";
    const last = days[days.length - 1];
    if (last?.label === label) last.groups.push(group);
    else days.push({ label, groups: [group] });
  }
  return days;
}

/** Rows whose title or body holds every typed word. */
export function filterNotices(
  rows: NotificationRow[],
  filter: { query: string; unreadOnly: boolean },
): NotificationRow[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter.unreadOnly && !isUnread(row)) return false;
    const text = `${row.title} ${row.body}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * One row's own unread words. A row that stands for several notices says its
 * numbers are its own (T811): "1 of 10" under a screen headed "233 unread"
 * read as a second, different total.
 */
export function groupUnreadText(unread: number, total: number): string {
  if (unread <= 0) return "";
  if (total <= 1) return "Unread";
  return unread === total ? `All ${total} unread` : `${unread} of these ${total} unread`;
}

/** The exact count in words; the bell's badge stops at 99+. */
export function unreadLine(unread: number, state: UnreadState = "ready"): string {
  if (state === "loading") return "Checking for unread…";
  if (state === "failed") return "Unread count could not be loaded";
  return unread > 0 ? `${unread} unread` : "Nothing unread";
}
