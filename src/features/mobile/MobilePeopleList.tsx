import { useEffect, useRef, useState, type ReactNode } from "react";
import { reportFailedPhoto } from "../../data/photoLinks";
import { plainText } from "../../data/plainText";
import { ChevronRight, Search } from "lucide-react";
import "./peoplePhone.css";
import { centralTodayIso } from "./mar";
import { ageOn, individualsCountText, type PersonStatus } from "./people";
import type { WorkspaceIndividual } from "./types";
import { personLabel } from "../../components/personLabel";

/** The photo, or initials when there is none (or its link has expired). */
export function PersonAvatar({
  person,
  size = 44,
}: {
  person: Pick<WorkspaceIndividual, "name" | "initials" | "color" | "photoUrl">;
  size?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const photo = person.photoUrl;
  if (photo && photo !== failedSrc) {
    return (
      <img
        className="msh-avatar"
        src={photo}
        alt=""
        onError={() => { setFailedSrc(photo); reportFailedPhoto(photo); }}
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
 * the shell, on one sheet, with search when the list is long — and always
 * on the Individuals tab (T581: the phone had no way to find a person by
 * name; the hosted homes hold 7 Individuals, under the old 6+ threshold
 * only by one).
 *
 * The row's second line is the Individual's age (and their home only when
 * the list spans homes — inside one home it would repeat itself). A caller
 * that knows today's work passes `statusFor`; the status is always words
 * beside a colored marker, never color alone.
 *
 * T775: a caller may pass `elsewhere`, the people in the viewer's other
 * homes. They stay off the home's own list and count; a name search finds
 * them under their own heading, each with their home, so a person living
 * elsewhere never reads as missing.
 */
export default function MobilePeopleList({
  people,
  elsewhere = [],
  onPick,
  emptyText = "No Individuals at this home.",
  trailingFor,
  statusFor,
  showCount = false,
  searchable = false,
  focusSearch = false,
}: {
  people: WorkspaceIndividual[];
  /** People this viewer may open who live in their other homes. */
  elsewhere?: WorkspaceIndividual[];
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
  /** Always offer the name search (the Individuals tab), not only past 6. */
  searchable?: boolean;
  /** Put the cursor in the search field on arrival (Home's "Find a person"). */
  focusSearch?: boolean;
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const showSearch = people.length > 6 || (searchable && people.length + elsewhere.length > 1);
  useEffect(() => {
    if (focusSearch && showSearch) searchRef.current?.focus();
  }, [focusSearch, showSearch]);
  const asked = query.trim().toLowerCase();
  // Name first; across homes the home's name finds its people too.
  const matches = (person: WorkspaceIndividual) =>
    person.name.toLowerCase().includes(asked) ||
    (person.site ?? "").toLowerCase().includes(asked);
  const filtered = asked ? people.filter(matches) : people;
  const foundElsewhere = asked ? elsewhere.filter(matches) : [];
  const todayIso = centralTodayIso();
  const everyone = [...people, ...elsewhere];
  const homes = new Set(people.map((person) => person.site));
  const oneHome = homes.size <= 1;
  const row = (person: WorkspaceIndividual, nameHome: boolean) => {
    const age = ageOn(person.dateOfBirth, todayIso);
    const meta = [age === null ? null : `Age ${age}`, nameHome ? person.site : null].filter(Boolean);
    // The status callers know covers the home on screen only.
    const status = people.includes(person) ? (statusFor?.(person) ?? null) : null;
    return (
      <button
        key={person.id}
        type="button"
        className="msh-row msh-person-row"
        onClick={() => onPick(person)}
      >
        <PersonAvatar person={person} size={48} />
        <span className="msh-row-main">
          <strong>{plainText(personLabel(person, everyone))}</strong>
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
  };

  return (
    <div className="msh-people">
      {showCount && people.length > 0 && (
        <p className="msh-people-count">
          {individualsCountText(people.length)}
          {oneHome && people[0].site ? ` · ${people[0].site}` : ""}
        </p>
      )}
      {showSearch && (
        <label className="msh-search msh-people-search">
          <Search size={20} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find by name"
            aria-label="Find an Individual by name"
          />
        </label>
      )}
      {people.length === 0 && !asked && <p className="msh-empty">{emptyText}</p>}
      {asked && people.length + elsewhere.length > 0 && filtered.length === 0 && (
        <p className="msh-empty" role="status">
          {foundElsewhere.length > 0
            ? `No one at this home matches “${query.trim()}”.`
            : `No one ${elsewhere.length > 0 ? "at any of your homes" : "here"} matches “${query.trim()}”.`}
        </p>
      )}
      {filtered.length > 0 && (
        <div className="msh-list msh-people-sheet">
          {filtered.map((person) => row(person, !oneHome))}
        </div>
      )}
      {foundElsewhere.length > 0 && (
        <section className="msh-people-elsewhere" aria-label="At your other homes">
          <h2>At your other homes</h2>
          <div className="msh-list msh-people-sheet">{foundElsewhere.map((person) => row(person, true))}</div>
        </section>
      )}
      {!asked && showCount && elsewhere.length > 0 && (
        <p className="msh-people-more">
          {`${individualsCountText(elsewhere.length)} at your other homes. Search by name to find them here.`}
        </p>
      )}
    </div>
  );
}
