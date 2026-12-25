import { agencyDay } from "./data/agencyDay";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  X,
  ChevronRight,
  FileText,
  Check,
  ArrowUpRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type { Requirement, Status } from "./domain";
import { AppSelect } from "./components/AppSelect";
import { plainText } from "./data/plainText";
export function Badge({ status }: { status: string }) {
  return (
    <span className={`badge ${status.toLowerCase().replaceAll(" ", "-")}`}>
      <span />
      {status}
    </span>
  );
}
export function Avatar({
  name,
  color = "purple",
  small = false,
  src,
}: {
  name: string;
  color?: string;
  small?: boolean;
  /** Uploaded portrait when present; initials stay the fallback. */
  src?: string | null;
}) {
  // A photo link can expire while a page stays open: fall back to initials.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photo = src && src !== failedSrc ? src : null;
  const initials = plainText(name)
    .split(" ")
    .map((x) => x[0])
    .slice(0, 2)
    .join("");
  return (
    <span className={`avatar ${color} ${small ? "small" : ""} ${photo ? "has-photo" : ""}`}>
      {photo ? <img src={photo} alt="" onError={() => setFailedSrc(photo)} /> : initials}
    </span>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  side = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Slides in from the right edge (a record's detail beside its list); full-screen on phones. */
  side?: boolean;
}) {
  // Callers mount Modal only while it is open, so the Dialog is controlled
  // open for its whole life and every dismissal ui-sdk offers (Escape,
  // backdrop press, the close button) routes to the caller's onClose,
  // which unmounts it. The parts keep the house markup and classes; the
  // title part wires the dialog's accessible name to the visible heading.
  // There is no trigger for ui-sdk to return focus to, so the element
  // focused at first render (before the dialog takes focus) is captured
  // and handed back as the content's finalFocus.
  const [returnFocusTo] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined"
      ? (document.activeElement as HTMLElement | null)
      : null,
  );
  // Unmount is how every close lands (onClose removes Modal), which can
  // outrun the Dialog's own focus return; restore it here so focus never
  // falls to <body> — the native <dialog> did this itself on removal.
  useEffect(() => {
    return () => {
      if (returnFocusTo?.isConnected) returnFocusTo.focus();
    };
  }, [returnFocusTo]);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogBackdrop className="modal-backdrop" />
      <DialogContent
        className={`modal ${wide ? "wide" : ""} ${side ? "side" : ""}`}
        finalFocus={() => returnFocusTo}
      >
        <div className="modal-head">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose className="icon-button" aria-label="Close dialog">
            <X size={20} />
          </DialogClose>
        </div>
        <div className="modal-body">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
export function Empty({
  title = "No requirements to show",
  text,
  mark = "quiet",
  actions,
  loading = false,
}: {
  title?: string;
  text?: string;
  /**
   * T629: "check" is the all-clear empty and must be asked for explicitly,
   * only where the page has checked the whole scope and found nothing owed.
   * The default is "quiet": a filtered-empty, nothing-filed-yet or loading
   * state must never wear the all-clear check.
   */
  mark?: "check" | "quiet" | "none";
  actions?: ReactNode;
  /** Still fetching: announced politely and never drawn as a result. */
  loading?: boolean;
}) {
  const shownMark = loading ? "none" : mark;
  return (
    <div
      className={`empty-state${shownMark === "none" ? " empty-state-bare" : ""}${shownMark === "quiet" ? " empty-state-quiet" : ""}`}
      role={loading ? "status" : undefined}
      aria-busy={loading ? "true" : undefined}
    >
      {shownMark !== "none" && (
        <span aria-hidden="true">{shownMark === "check" ? <Check size={26} /> : null}</span>
      )}
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {actions ? <div className="empty-state-actions">{actions}</div> : null}
    </div>
  );
}
export function PageHeading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {children ? <div className="heading-actions">{children}</div> : null}
    </div>
  );
}
export function RequirementTable({
  items,
  onSelect,
  compact = false,
  empty,
}: {
  items: Requirement[];
  onSelect: (r: Requirement) => void;
  compact?: boolean;
  /** T630: the scope-aware empty state the page builds (what is filtered, how to clear it). */
  empty?: ReactNode;
}) {
  if (!items.length) return <>{empty ?? <Empty />}</>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Requirement</th>
            {!compact && <th>Individual / site</th>}
            <th>Assigned to</th>
            <th>Due date</th>
            <th>Status</th>
            <th>
              <span className="sr-only">View</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} onClick={() => onSelect(r)}>
              <td>
                <button
                  className="table-title"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(r);
                  }}
                >
                  {r.title}
                </button>
                <span className="cell-sub">
                  {compact ? `${r.person} · ${r.site}` : r.category}
                </span>
              </td>
              {!compact && (
                <td>
                  {r.person}
                  <span className="cell-sub">{r.site}</span>
                </td>
              )}
              <td>
                <span className="person-cell">
                  <Avatar name={r.owner} small />
                  {r.owner}
                </span>
              </td>
              <td
                className={
                  r.status === "Overdue" || r.status === "Expired"
                    ? "overdue-text"
                    : ""
                }
              >
                {formatDate(r.due)}
              </td>
              <td>
                <Badge status={r.status} />
              </td>
              <td>
                <ChevronRight size={16} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function formatDate(date: string) {
  return new Date(`${agencyDay(date)}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}
export function formatDateLong(date: string) {
  return new Date(`${agencyDay(date)}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function dateParts(date: string) {
  const parsed = new Date(`${agencyDay(date)}T12:00:00`);
  return {
    month: parsed.toLocaleDateString("en-US", { month: "short" }),
    day: String(parsed.getDate()),
  };
}

export function DueChip({
  date,
  status = "Current",
}: {
  date: string;
  status?: string;
}) {
  const { month, day } = dateParts(date);
  const tone =
    status === "Overdue" ? "overdue" : status === "Due soon" ? "due-soon" : "current";
  return (
    <span
      className={`due-chip ${tone}`}
      title={`${status}: ${month} ${day}`}
      aria-label={`${status} ${month} ${day}`}
    >
      <span className="due-chip-month">{month}</span>
      <span className="due-chip-day">{day}</span>
    </span>
  );
}
export function FilterBar({
  query,
  setQuery,
  status,
  setStatus,
  count,
  statuses,
}: {
  query: string;
  setQuery: (s: string) => void;
  /** Leave out status/setStatus when the page's tabs already filter by status. */
  status?: string;
  setStatus?: (s: string) => void;
  count: number;
  statuses?: string[];
}) {
  return (
    <div className="filter-bar">
      <div className="input-search">
        <Search size={17} />
        <input
          aria-label="Search this list"
          placeholder="Search requirements, individuals, or sites…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="filter-right">
        <span>{count} results</span>
        {status !== undefined && setStatus && (<>
        <SlidersHorizontal size={16} />
        <AppSelect
          ariaLabel="Filter by status"
          value={status}
          onChange={setStatus}
          options={
            statuses ?? [
              "All statuses",
              "Compliant",
              "Due soon",
              "Upcoming",
              "Overdue",
              "Expired",
              "Pending review",
            ]
          }
        />
        </>)}
      </div>
    </div>
  );
}
export function SourceCard({
  item,
  onClick,
}: {
  item: Requirement;
  onClick?: () => void;
}) {
  return (
    <button className="source-card" onClick={onClick}>
      <span className="file-icon">
        <FileText size={20} />
      </span>
      <span>
        <strong>{item.source}</strong>
        <small>
          Source document · Page {item.page}
        </small>
      </span>
      <ArrowUpRight size={17} />
    </button>
  );
}
export function matchesStatus(item: Requirement, status: string) {
  return status === "All statuses" || item.status === (status as Status);
}
