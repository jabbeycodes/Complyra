/**
 * The bottom navigation on the platform's regular pages in mobile view.
 *
 * The mobile shell has its own pill for its own screens; this is the same
 * pill — same role-gated destinations from bottomNav.ts over the same
 * tile gates — rendered by the desktop layout when it is showing in a
 * mobile context (a phone-width viewport, or a deep-linked page under the
 * persisted mobile-view pick). It adds the one behavior the long desktop
 * pages need: collapse to a remnant on scroll down, restore on tap or
 * scroll up (see scrollNav.ts).
 *
 * Tapping a destination hands the intent to the app, which returns to
 * the mobile shell at that destination — the pill's destinations are
 * shell views, and there is exactly one implementation of each. More is not
 * a destination: its sheet opens here, over the page, and only a tapped row
 * goes anywhere. (It used to return to the shell first, so the page and its
 * address were gone before anything was picked.)
 */
import { plainText } from "../../data/plainText";
import { useMemo, useState } from "react";
import { pageVisible } from "../../data/status";
import type { SessionUser } from "../../data/types";
import BottomNavPill from "./BottomNavPill";
import { bottomNavItems, moreSheetTiles, type BottomNavId } from "./bottomNav";
import { MoreSheet } from "./MobileShell";
import { mobileTiles, type MobileTileId } from "./tiles";
import { useScrollCollapse } from "./useScrollCollapse";
import "./mobile.css";

export default function PlatformBottomNav({
  session,
  queueCount,
  messageCount,
  activeId,
  fromTasks = false,
  onDestination,
  currentTile,
  onTile,
  onSwitchHome,
  onSettings,
  onDesktopView,
  onSignOut,
}: {
  session: SessionUser;
  queueCount: number;
  /** T784: unread messages, for More and its Messages row. */
  messageCount: number;
  activeId: BottomNavId | null;
  /** This page was opened from a row in My Tasks, so Tasks stays marked. */
  fromTasks?: boolean;
  onDestination: (id: Exclude<BottomNavId, "more">) => void;
  /** The More row for this page, read when the sheet opens. */
  currentTile: () => MobileTileId | "settings" | null;
  onTile: (id: MobileTileId) => void;
  onSwitchHome?: () => void;
  onSettings: () => void;
  onDesktopView: () => void;
  onSignOut: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const tiles = useMemo(
    () =>
      mobileTiles({
        roleKey: session.roleKey,
        permissions: session.permissions,
        canPage: (page) => pageVisible(session, page),
      }),
    [session],
  );
  const items = useMemo(
    () => bottomNavItems(tiles, { dashboard: pageVisible(session, "Dashboard") }),
    [tiles, session],
  );
  const { collapsed, restore } = useScrollCollapse();
  return (
    <>
      <BottomNavPill
        items={items}
        activeId={fromTasks ? "tasks" : activeId}
        taskCount={queueCount}
        messageCount={messageCount}
        onSelect={(id) => (id === "more" ? setMoreOpen(true) : onDestination(id))}
        collapsed={collapsed}
        onRestore={restore}
      />
      {moreOpen && (
        <MoreSheet
          tiles={moreSheetTiles(tiles)}
          messageCount={messageCount}
          currentTile={currentTile()}
          userName={plainText(session.fullName)}
          onTile={onTile}
          onSwitchHome={onSwitchHome}
          onSettings={pageVisible(session, "Settings") ? onSettings : undefined}
          onDesktopView={onDesktopView}
          onSignOut={onSignOut}
          onClose={() => setMoreOpen(false)}
        />
      )}
    </>
  );
}
