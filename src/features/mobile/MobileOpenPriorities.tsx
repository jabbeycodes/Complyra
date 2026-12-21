/**
 * Open priorities on the phone Home (mobile remainders, 2026-12-21).
 *
 * The desktop bell dialog lists "Open priorities" (overdue, expired and
 * pending-review requirements) under the notifications. The phone shell
 * never carried that list: its bell opens the phone Notifications screen,
 * so on a phone the priorities had no home at all. This card brings the
 * same list (App's `alertItems`, the exact rows the desktop dialog shows)
 * to the phone Home, scoped to the home in view the way the Home's task
 * slice is (simulation batch 17: another house's items must not appear
 * under this house's name).
 *
 * 80-year-old test: a plain heading with the count, at most three rows,
 * each with the status in words beside an icon, 48px+ rows, and one
 * full-width "See all" button when there are more.
 */
import { ChevronRight, CircleAlert, Clock3 } from "lucide-react";
import type { Requirement } from "../../domain";

/** Statuses the desktop dialog counts as open priorities. */
const PRIORITY_STATUSES = ["Overdue", "Expired", "Pending review"] as const;
const RANK: Record<string, number> = { Overdue: 0, Expired: 1, "Pending review": 2 };

/** How many rows the Home shows before "See all". */
export const OPEN_PRIORITIES_SHOWN = 3;

/**
 * This home's open priorities, most urgent first (overdue, then expired,
 * then waiting on a review; by due date within each). With no home in
 * view the list is empty: the Home is showing the home picker then.
 */
export function openPrioritiesForHome(
  items: readonly Requirement[],
  homeName: string | null,
): Requirement[] {
  if (!homeName) return [];
  return items
    .filter(
      (r) =>
        r.site === homeName &&
        (PRIORITY_STATUSES as readonly string[]).includes(r.status),
    )
    .sort(
      (a, b) =>
        (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) ||
        String(a.due).localeCompare(String(b.due)),
    );
}

export default function MobileOpenPriorities({
  items,
  homeName,
  onOpen,
  onSeeAll,
}: {
  /** This home's priorities, already ordered (openPrioritiesForHome). */
  items: Requirement[];
  homeName: string;
  onOpen: (item: Requirement) => void;
  /** Omitted when the person cannot open the Requirements page. */
  onSeeAll?: () => void;
}) {
  if (items.length === 0) return null;
  const shown = items.slice(0, OPEN_PRIORITIES_SHOWN);
  return (
    <section className="msh-priorities" aria-labelledby="msh-priorities-heading">
      <h2 id="msh-priorities-heading" className="msh-priorities-heading">
        Open priorities <span className="msh-priorities-count">{items.length}</span>
      </h2>
      <p className="msh-priorities-note">
        Overdue, expired or waiting on a review at {homeName}.
      </p>
      <ul className="msh-priorities-list">
        {shown.map((item) => {
          const waiting = item.status === "Pending review";
          const Icon = waiting ? Clock3 : CircleAlert;
          return (
            <li key={item.id}>
              <button
                type="button"
                className="msh-priority-row"
                onClick={() => onOpen(item)}
              >
                <span className="msh-row-main">
                  <strong>{item.title}</strong>
                  <small>{item.person === "Site-wide" ? homeName : item.person}</small>
                  <span
                    className={`msh-priority-status ${waiting ? "is-waiting" : "is-late"}`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {item.status}
                  </span>
                </span>
                <ChevronRight className="msh-chevron" size={20} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      {onSeeAll && items.length > shown.length && (
        <button type="button" className="msh-priorities-all" onClick={onSeeAll}>
          See all {items.length} open priorities
        </button>
      )}
    </section>
  );
}
