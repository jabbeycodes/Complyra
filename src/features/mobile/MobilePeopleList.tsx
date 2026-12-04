import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Search } from "lucide-react";
import "./peoplePhone.css";
import { centralTodayIso } from "./mar";
import { ageOn, individualsCountText, type PersonStatus } from "./people";
import type { WorkspaceIndividual } from "./types";

/** The photo, or initials when there is none (or its link has expired). */
export function PersonAvatar({
  person,
  size = 44,
}: {
  person: Pick<WorkspaceIndividual, "name" | "initials" | "color" | "photoUrl">;
  size?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (person.photoUrl && person.photoUrl !== failedSrc) {
    return (
      <img
        className="msh-avatar"
        src={person.photoUrl}
        alt=""
        onError={() => setFailedSrc(person.photoUrl ?? null)}
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="msh-avatar msh-avatar-initials"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        background: "var(--color-h-efe4d4)",
        color: "var(--color-h-6f4a2e)",
      }}
    >
      {person.initials}
    </span>
  );
}

/**
 * Scoped people picker shared by the phone flows (Individuals, MAR, ISP,
 * Health, Quick log, Site notes): the Individuals of the home picked in
 * the shell, on one sheet, with search when the list is long.
 *
 * The row's second line is the Individual's age (and their home only when
 * the list spans homes — inside one home it would repeat itself). A caller
 * that knows today's work passes `statusFor`; the status is always words
 * beside a colored marker, never color alone.
 */
export default function MobilePeopleList({
  people,
  onPick,
  emptyText = "No Individuals at this home.",
  trailingFor,
  statusFor,
  showCount = false,
}: {
  people: WorkspaceIndividual[];
  onPick: (person: WorkspaceIndividual) => void;
  emptyText?: string;
  /**
   * Optional right-hand content per row (the Personal Spending
   * chooser's per-person balance). Callers own its styling; money
   * amounts must use a non-truncating class (see .msh-row-amount).
   */
  trailingFor?: (person: WorkspaceIndividual) => ReactNode;
  /** Optional status line per row (today's meds on the Individuals tab). */
  statusFor?: (person: WorkspaceIndividual) => PersonStatus | null;
  /** Show "N Individuals · Home" above the sheet. */
  showCount?: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((person) => person.name.toLowerCase().includes(q));
  }, [people, query]);
  const todayIso = centralTodayIso();
  const homes = new Set(people.map((person) => person.site));
  const oneHome = homes.size <= 1;

  return (
    <div className="msh-people">
      {showCount && people.length > 0 && (
        <p className="msh-people-count">
          {individualsCountText(people.length)}
          {oneHome && people[0].site ? ` · ${people[0].site}` : ""}
        </p>
      )}
      {people.length > 6 && (
        <label className="msh-search msh-people-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search Individuals"
            aria-label="Search Individuals"
          />
        </label>
      )}
      {filtered.length === 0 && <p className="msh-empty">{emptyText}</p>}
      {filtered.length > 0 && (
        <div className="msh-list msh-people-sheet">
          {filtered.map((person) => {
            const age = ageOn(person.dateOfBirth, todayIso);
            const meta = [
              age === null ? null : `Age ${age}`,
              oneHome ? null : person.site,
            ].filter(Boolean);
            const status = statusFor?.(person) ?? null;
            return (
              <button
                key={person.id}
                type="button"
                className="msh-row msh-person-row"
                onClick={() => onPick(person)}
              >
                <PersonAvatar person={person} size={48} />
                <span className="msh-row-main">
                  <strong>{person.name}</strong>
                  {meta.length > 0 && <small>{meta.join(" · ")}</small>}
                  {status && (
                    <small className={`msh-person-status is-${status.tone}`}>
                      <span className="msh-person-dot" aria-hidden="true" />
                      {status.text}
                    </small>
                  )}
                </span>
                {trailingFor?.(person)}
                <ChevronRight className="msh-chevron" size={18} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
