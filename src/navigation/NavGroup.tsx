import { useEffect, useId, useState, type ReactNode } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronDown, Clock } from "lucide-react";
import { readNavGroupOpen, writeNavGroupOpen } from "../data/navGroups";

/**
 * One menu group that opens and closes (#53). Arriving on a page opens its
 * group, however the reader got there, so the menu always shows where they
 * are. Only the reader's own press is remembered.
 */
export default function NavGroup({
  title, userId, startsOpen, page, holdsPage, pages, waiting, children,
}: {
  title: string;
  userId: string;
  startsOpen: boolean;
  /** The page on screen, and whether this group lists it, or the list it opened from. */
  page: string;
  holdsPage: boolean;
  /** How many pages the group lists. */
  pages: number;
  /** The sum of the badges inside, shown while the group is closed. */
  waiting: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => holdsPage || readNavGroupOpen(userId, title, startsOpen));
  useEffect(() => {
    if (holdsPage) setOpen(true);
  }, [page, holdsPage]);
  const panelId = useId();
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        writeNavGroupOpen(userId, title, next);
      }}
      className={`nav-group${open ? " is-open" : ""}`}
    >
      <CollapsibleTrigger className="nav-group-toggle" aria-controls={panelId}>
        <span className="nav-group-name">
          <span className="nav-label">{title}</span>
          {!open && (waiting > 0 ? (
            <span className="nav-group-note is-waiting"><Clock size={14} aria-hidden="true" />{waiting} waiting</span>
          ) : (
            <span className="nav-group-note">{pages} {pages === 1 ? "page" : "pages"}</span>
          ))}
        </span>
        <ChevronDown size={16} className="nav-group-caret" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsiblePanel id={panelId} keepMounted className="nav-group-items">{children}</CollapsiblePanel>
    </Collapsible>
  );
}
