/**
 * NotificationBell — the topbar bell with a real unread badge.
 *
 * Replaces the old dot indicator. The badge shows the unread count
 * (capped at "99+") and the aria-label always carries the count so
 * screen readers announce it.
 */
import { Bell } from "lucide-react";
import "./notifications.css";
import { unreadBadgeText } from "./notify";

interface NotificationBellProps {
  unread: number;
  onOpen: () => void;
  disabled?: boolean;
}

export default function NotificationBell({
  unread,
  onOpen,
  disabled = false,
}: NotificationBellProps) {
  const safeUnread = Math.max(0, Math.floor(unread));
  const label =
    safeUnread === 0
      ? "Notifications, no unread notifications"
      : `Notifications, ${safeUnread} unread`;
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
      {safeUnread > 0 && (
        // #516 retest badge overlap: data-chars lets the bell reserve room
        // for a wide count ("99+") so the badge grows away from the glyph.
        <span
          className="notif-badge"
          data-chars={String(unreadBadgeText(safeUnread).length)}
          aria-hidden="true"
        >
          {unreadBadgeText(safeUnread)}
        </span>
      )}
    </button>
  );
}
