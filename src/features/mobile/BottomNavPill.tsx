/**
 * The floating bottom navigation pill — one component, two homes.
 *
 * The mobile shell renders it on its own screens (always expanded, as
 * shipped with the clean redesign); the desktop layout renders it across
 * the regular pages in mobile view via PlatformBottomNav, where it can
 * collapse to a slim remnant on scroll down. Destinations come from the
 * shared role-gated config in bottomNav.ts — an item a role cannot use
 * is never passed in.
 *
 * Collapsed is a remnant, not a disappearance: a slim tappable pill that
 * says what it does ("Navigation", with a raise chevron) and restores the
 * full pill on tap.
 *
 * Selection (design sample, Dinggao-inspired): one decorative bead
 * travels to the active destination instead of each item painting its
 * own background. The bead is aria-hidden; the active item still says
 * aria-current="page" and keeps its own ink and weight. data-dir tells
 * the CSS which edge leads so the bead stretches in transit and settles
 * round (chrome.css, section 4).
 */
import {
  ChartColumn,
  ChevronUp,
  Home,
  LayoutGrid,
  ListTodo,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useId, useRef, type CSSProperties } from "react";
import { unreadTotalText } from "../../data/messaging";
import { unreadBadgeText } from "../notifications/notify";
import type { BottomNavId, BottomNavItem } from "./bottomNav";

const NAV_ICONS: Record<BottomNavId, LucideIcon> = {
  home: Home,
  dashboard: ChartColumn,
  tasks: ListTodo,
  people: Users,
  more: LayoutGrid,
};

export default function BottomNavPill({
  items,
  activeId,
  taskCount,
  messageCount = 0,
  onSelect,
  collapsed = false,
  onRestore,
}: {
  items: BottomNavItem[];
  activeId: BottomNavId | null;
  taskCount: number;
  /** T784: unread messages, shown on More, where Messages lives. */
  messageCount?: number;
  onSelect: (id: BottomNavId) => void;
  collapsed?: boolean;
  onRestore?: () => void;
}) {
  const messageNoteId = useId();
  const messageNote = unreadTotalText(messageCount);
  const activeIndex = items.findIndex((item) => item.id === activeId);
  // Direction of the last move, derived during render from the previous
  // index so the bead's leading edge is right on the very first frame.
  const lastIndex = useRef(activeIndex);
  const lastDir = useRef<"left" | "right" | undefined>(undefined);
  if (activeIndex >= 0 && lastIndex.current >= 0 && activeIndex !== lastIndex.current) {
    lastDir.current = activeIndex > lastIndex.current ? "right" : "left";
  }
  if (activeIndex >= 0) lastIndex.current = activeIndex;
  const beadIndex = activeIndex >= 0 ? activeIndex : Math.max(lastIndex.current, 0);
  if (collapsed) {
    return (
      <button
        type="button"
        className="msh-bottomnav-remnant"
        aria-label="Show navigation"
        onClick={onRestore}
      >
        <ChevronUp size={16} aria-hidden="true" />
        <span>Navigation</span>
      </button>
    );
  }
  return (
    <>
    {/* T747: paper behind the pill, so the page ends above it. */}
    <div className="msh-bottomnav-dock" aria-hidden="true" />
    <nav
      className="msh-bottomnav"
      aria-label="Mobile"
      data-count={items.length}
    >
      <span
        className="msh-nav-bead"
        aria-hidden="true"
        data-dir={lastDir.current}
        data-hidden={activeIndex < 0 ? "" : undefined}
        style={
          {
            "--nav-count": items.length,
            "--nav-index": beadIndex,
          } as CSSProperties
        }
      />
      {items.map((item) => {
        const Icon = NAV_ICONS[item.id];
        return (
          <button
            key={item.id}
            type="button"
            className={`msh-nav-item${activeId === item.id ? " active" : ""}`}
            aria-label={item.label}
            aria-describedby={item.id === "more" && messageNote ? messageNoteId : undefined}
            aria-current={activeId === item.id ? "page" : undefined}
            onClick={() => onSelect(item.id)}
          >
            <span className="msh-nav-icon">
              <Icon size={22} aria-hidden="true" />
              {item.id === "tasks" && taskCount > 0 && (
                <span className="msh-nav-badge">{taskCount}</span>
              )}
              {item.id === "more" && messageNote && (
                <span className="msh-nav-badge">{unreadBadgeText(messageCount)}</span>
              )}
            </span>
            <span className="msh-nav-label">{item.label}</span>
          </button>
        );
      })}
    </nav>
    {messageNote && (
      <span id={messageNoteId} hidden>
        {messageNote}
      </span>
    )}
    </>
  );
}
