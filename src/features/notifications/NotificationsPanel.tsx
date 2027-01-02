/**
 * NotificationsPanel — the real notifications drawer content.
 *
 * Fed by useNotifications (REAL rows, newest first). Supports unread-only
 * filtering, mark-as-read on a row, mark-all-read, and deep-link
 * navigation. Empty state when there is nothing to show; an error state
 * when the read fails. Status is conveyed with icon + text, never color
 * alone.
 */
import { useState } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Toggle } from "@ui-sdk/react/toggle";
import {
  AlertTriangle,
  BadgeCheck,
  BellOff,
  CheckCheck,
  CircleAlert,
  CalendarDays,
  Clock,
  FileWarning,
  GraduationCap,
  Pill,
  RefreshCw,
  X,
} from "lucide-react";
import type { NotificationCategory, NotificationType } from "./notify";
import {
  notificationCategory,
  notificationCategoryCounts,
  groupNotifications,
  isUnread,
  metaForType,
  type NotificationGroup,
} from "./notify";
import type { NotificationRow } from "./useNotifications";
import "./notifications.css";

function iconForType(type: NotificationType) {
  switch (type) {
    case "training.assigned":
    case "training.due_soon":
    case "training.overdue":
      return GraduationCap;
    case "certificate.expiring":
    case "certificate.expired":
    case "certificate.submitted":
    case "certificate.rejected":
      return FileWarning;
    case "med.low_stock":
      return Pill;
    case "appointment.scheduled":
    case "appointment.changed":
    case "appointment.cancelled":
    case "appointment.reminder":
      return CalendarDays;
    case "checklist.assigned":
      return Clock;
    case "checklist.late":
    case "checklist.missed":
      return AlertTriangle;
    case "checklist.submitted":
    case "certificate.approved":
      return BadgeCheck;
    default:
      return CircleAlert;
  }
}

export function formatRelativeTime(createdAt: string, now: number = Date.now()): string {
  const created = new Date(createdAt).getTime();
  if (Number.isNaN(created)) return "Recently";
  const diff = now - created;
  if (diff < 0) return "Recently";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(createdAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

interface NotificationsPanelProps {
  notifications: NotificationRow[];
  unread: number;
  loading: boolean;
  error: string | null;
  onMarkRead: (id: string) => void;
  /** Batch-mark a group's members read in one call (falls back to per-row). */
  onMarkManyRead?: (ids: string[]) => void;
  onMarkAllRead: () => void;
  /** Navigate to the notification's deep link (app route like /checklists/<id>). */
  onNavigate: (deepLink: string, row: NotificationRow) => void;
  /**
   * T575: only for a panel that stands on its own. Inside the app Modal
   * (App.tsx) the Modal already carries the "Notifications" title and the
   * one close button, so the panel adds neither — no nested header, no
   * second close.
   */
  onClose?: () => void;
  onRetry?: () => void;
}

export default function NotificationsPanel({
  notifications,
  unread,
  loading,
  error,
  onMarkRead,
  onMarkManyRead,
  onMarkAllRead,
  onNavigate,
  onClose,
  onRetry,
}: NotificationsPanelProps) {
  const [showUnreadOnly, setShowUnreadOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  // T652: one type at a time. A type whose last notice went away falls
  // back to all types instead of an empty list under a missing choice.
  const [pickedType, setPickedType] = useState<NotificationCategory | "all">("all");
  const types = notificationCategoryCounts(notifications);
  const typeFilter = types.some((type) => type.id === pickedType) ? pickedType : "all";
  const visible = notifications.filter(
    (row) =>
      (!showUnreadOnly || isUnread(row)) &&
      (typeFilter === "all" || notificationCategory(row.type) === typeFilter),
  );
  // Batches 51/52/58: collapse repeats about one subject into a single
  // counted row; the members stay individually reachable via expansion.
  const groups = groupNotifications(visible);

  function markGroupRead(group: NotificationGroup) {
    const ids = group.rows.filter(isUnread).map((row) => row.id);
    if (ids.length === 0) return;
    if (onMarkManyRead) onMarkManyRead(ids);
    else ids.forEach((id) => onMarkRead(id));
  }

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function renderRow(n: NotificationRow) {
    const Icon = iconForType(n.type);
    const meta = metaForType(n.type);
    const unreadRow = isUnread(n);
    return (
      <button
        type="button"
        className={`notif-row${unreadRow ? " unread" : ""}`}
        onClick={() => {
          if (unreadRow) onMarkRead(n.id);
          onNavigate(n.deep_link, n);
        }}
        aria-label={`${meta.label}: ${n.title}${unreadRow ? " (unread)" : ""}`}
      >
        <span className={`notif-icon status-${meta.status}`} aria-hidden="true">
          <Icon size={17} />
        </span>
        <span className="notif-text">
          <span className="notif-meta">
            <span className={`notif-status status-${meta.status}`}>
              {meta.label}
            </span>
            <span className="notif-time">
              {formatRelativeTime(n.created_at)}
            </span>
          </span>
          <strong>{n.title}</strong>
          <small>{n.body}</small>
        </span>
      </button>
    );
  }

  return (
    <div className={`notif-panel${onClose ? "" : " is-hosted"}`} role="region" aria-label="Notifications">
      <div className={`notif-panel-head${onClose ? "" : " is-hosted"}`}>
        {onClose && <h2>Notifications</h2>}
        <div className="notif-panel-actions">
          {types.length > 1 && (
            <select
              className="notif-type-filter"
              aria-label="Show notification type"
              value={typeFilter}
              onChange={(event) => setPickedType(event.target.value as NotificationCategory | "all")}
            >
              <option value="all">All types ({notifications.length})</option>
              {types.map((type) => (
                <option key={type.id} value={type.id}>{type.label} ({type.count})</option>
              ))}
            </select>
          )}
          <Toggle
            className="notif-filter-toggle"
            pressed={showUnreadOnly}
            onPressedChange={setShowUnreadOnly}
          >
            {showUnreadOnly ? `Unread only (${visible.length})` : "Unread only"}
          </Toggle>
          {unread > 0 && (
            <button
              type="button"
              className="notif-mark-all"
              onClick={onMarkAllRead}
            >
              <CheckCheck size={15} aria-hidden="true" />
              Mark all read
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="notif-close"
              onClick={onClose}
              aria-label="Close notifications"
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {loading && notifications.length === 0 ? (
        <div className="notif-state">
          <RefreshCw size={20} className="notif-spin" aria-hidden="true" />
          <p>Loading notifications…</p>
        </div>
      ) : error ? (
        <div className="notif-state notif-error" role="alert">
          <CircleAlert size={20} aria-hidden="true" />
          <p>Couldn't load notifications.</p>
          <small>{error}</small>
          {onRetry && (
            <button type="button" className="button" onClick={onRetry}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          )}
        </div>
      ) : visible.length === 0 ? (
        <div className="notif-state">
          <BellOff size={22} aria-hidden="true" />
          <p>
            {!showUnreadOnly
              ? "You're all caught up."
              : typeFilter === "all" ? "No unread notifications." : "No unread notifications of this type."}
          </p>
          <small>
            {showUnreadOnly
              ? "Everything here has been read."
              : "New training assignments, expiring certificates, low meds, and checklist events will appear here."}
          </small>
        </div>
      ) : (
        <ul className="notif-list">
          {groups.map((group) => {
            if (group.rows.length === 1) {
              return <li key={group.key}>{renderRow(group.head)}</li>;
            }
            const head = group.head;
            const Icon = iconForType(head.type);
            const meta = metaForType(head.type);
            const expanded = expandedGroups.has(group.key);
            return (
              <li key={group.key} className="notif-group">
                <Collapsible
                  open={expanded}
                  onOpenChange={(next) => {
                    if (next !== expanded) toggleGroup(group.key);
                  }}
                >
                <div className={`notif-row notif-group-head${group.unreadCount > 0 ? " unread" : ""}`}>
                  <button
                    type="button"
                    className="notif-group-main"
                    onClick={() => {
                      markGroupRead(group);
                      onNavigate(head.deep_link, head);
                    }}
                    aria-label={`${meta.label}: ${head.title} (${group.rows.length} notices${group.unreadCount > 0 ? `, ${group.unreadCount} unread` : ""})`}
                  >
                    <span className={`notif-icon status-${meta.status}`} aria-hidden="true">
                      <Icon size={17} />
                    </span>
                    <span className="notif-text">
                      <span className="notif-meta">
                        <span className={`notif-status status-${meta.status}`}>
                          {meta.label}
                        </span>
                        <span className="notif-time">
                          {formatRelativeTime(head.created_at)}
                        </span>
                      </span>
                      <strong>{head.title}</strong>
                      <small>{head.body}</small>
                    </span>
                    <span className="notif-count" aria-hidden="true">
                      ×{group.rows.length}
                    </span>
                  </button>
                  <CollapsibleTrigger
                    className="notif-group-toggle"
                    aria-label={expanded ? "Hide the individual notices" : `Show all ${group.rows.length} notices`}
                  >
                    {expanded ? "Hide" : "Show all"}
                  </CollapsibleTrigger>
                </div>
                <CollapsiblePanel>
                  <ul className="notif-group-members">
                    {group.rows.map((n) => (
                      <li key={n.id}>{renderRow(n)}</li>
                    ))}
                  </ul>
                </CollapsiblePanel>
                </Collapsible>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
