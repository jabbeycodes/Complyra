/**
 * NotificationBell — the topbar bell with a real unread badge.
 *
 * Replaces the old dot indicator. The badge shows the unread count
 * (capped at "99+") and the aria-label always carries the count so
 * screen readers announce it.
 */
import { Bell } from "lucide-react";
import "./notifications.css";
import { bellUnread, type UnreadState } from "./notify";

interface NotificationBellProps {
  unread: number;
  /** T818: while loading or failed the count is unknown, not zero. */
  unreadState?: UnreadState;
  onOpen: () => void;
  disabled?: boolean;
}

export default function NotificationBell({
  unread,
  unreadState = "ready",
  onOpen,
  disabled = false,
}: NotificationBellProps) {
  const { label, badge, known } = bellUnread(unread, unreadState, "Notifications, no unread notifications");
  return (
    <button
      type="button"
      className="notification-button icon-button notif-bell"
      aria-label={label}
      aria-haspopup="dialog"
      onClick={onOpen}
      disabled={disabled}
    >
      <Bell size={19} aria-hidden="true" />
      {badge && (
        // #516 retest badge overlap: data-chars lets the bell reserve room
        // for a wide count ("99+") so the badge grows away from the glyph.
        <span
          className={`notif-badge${known ? "" : " is-unknown"}`}
          data-chars={String(badge.length)}
          aria-hidden="true"
        >
          {badge}
        </span>
      )}
    </button>
  );
}
