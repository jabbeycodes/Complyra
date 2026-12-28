import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Check, ChevronDown, Search, Users, X } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { Avatar } from "../components";
import {
  alphabetical,
  searchPeople,
  type FilterPerson,
} from "./personFilterMatch";
import "./PersonFilter.css";

export type { FilterPerson } from "./personFilterMatch";

/** The width at or below which the filter opens as a bottom sheet. */
export const PERSON_FILTER_SHEET_QUERY = "(max-width: 640px)";

const AVATAR_TONES = ["green", "purple", "peach", "blue", "pink"] as const;

/** A stable house avatar tone per person, so a face keeps its color. */
function toneFor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function useMatches(query: string): boolean {
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}

/**
 * The house person filter: a pill that opens a searchable, multi-select
 * people picker — a popover anchored to the pill on desktop, a bottom
 * sheet (drag handle, swipe to dismiss) on a phone. Both ride
 * @ui-sdk/react's Popover, which owns focus entry/return, Escape,
 * outside press and the sheet's spring and swipe (and drops the motion
 * under reduced motion).
 *
 * Selection filters the surface immediately — there is no Apply step.
 * The footer button only closes the panel and states the live result
 * ("Show 6 shifts for 2 people"). Picked people stay visible beside the
 * pill as removable chips, with Clear all always present.
 *
 * A swipe may dismiss the sheet (unlike MobileSheet, which refuses it):
 * nothing here is in-progress input — every tap has already applied.
 */
export function PersonFilter({
  label,
  noun = "person",
  people,
  frequentIds = [],
  frequentLabel = "Frequent",
  selected,
  onChange,
  resultLabel,
  sheet,
}: {
  /** The pill's plain label ("Staff"). */
  label: string;
  /** Singular noun for counts and the search hint. */
  noun?: string;
  people: FilterPerson[];
  /** Ids pinned above the A–Z list, in order. Unknown ids are skipped. */
  frequentIds?: string[];
  /** Heading for the pinned group; say where it comes from. */
  frequentLabel?: string;
  selected: string[];
  onChange: (ids: string[]) => void;
  /** The live result line on the close button, from the pending selection. */
  resultLabel: (ids: string[]) => string;
  /** Force the sheet (true) or popover (false); defaults to the viewport. */
  sheet?: boolean;
}) {
  const phone = useMatches(PERSON_FILTER_SHEET_QUERY);
  const asSheet = sheet ?? phone;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const chosen = selected.map((id) => byId.get(id)).filter((p): p is FilterPerson => !!p);
  const selectedSet = new Set(selected);
  const plural = (n: number) => `${n} ${n === 1 ? noun : `${noun === "person" ? "people" : `${noun}s`}`}`;

  const frequent = frequentIds
    .map((id) => byId.get(id))
    .filter((p): p is FilterPerson => !!p);
  const everyone = useMemo(() => alphabetical(people), [people]);
  const matches = useMemo(() => searchPeople(people, query), [people, query]);
  const searching = query.trim().length > 0;

  const toggle = (id: string) => {
    onChange(selectedSet.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  const clearAll = () => onChange([]);

  const rowKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(".person-filter-row") ?? [],
    );
    const at = rows.indexOf(event.currentTarget);
    const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) next.focus();
    else if (event.key === "ArrowUp") {
      listRef.current?.closest(".person-filter-panel")?.querySelector<HTMLInputElement>("input")?.focus();
    }
  };

  const row = (person: FilterPerson, group: string) => {
    const on = selectedSet.has(person.id);
    return (
      <li key={`${group}-${person.id}`}>
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          className={`person-filter-row${on ? " is-on" : ""}`}
          onClick={() => toggle(person.id)}
          onKeyDown={rowKeys}
        >
          <Avatar name={person.name} color={toneFor(person.id)} />
          <span className="person-filter-row-text">
            <span className="person-filter-row-name">{person.name}</span>
            {person.detail ? (
              <span className="person-filter-row-detail">{person.detail}</span>
            ) : null}
          </span>
          <span className="person-filter-check" aria-hidden="true">
            {on ? <Check size={18} strokeWidth={2.6} /> : null}
          </span>
        </button>
      </li>
    );
  };

  const section = (title: string, list: FilterPerson[], group: string) =>
    list.length ? (
      <section className="person-filter-group" aria-label={title} key={group}>
        <h4 className="person-filter-group-title">{title}</h4>
        <ul role="group" aria-label={title}>
          {list.map((p) => row(p, group))}
        </ul>
      </section>
    ) : null;

  return (
    <div className="person-filter">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        presentation={asSheet ? "sheet" : "popover"}
      >
        <PopoverTrigger
          className={`person-filter-pill${chosen.length ? " is-active" : ""}`}
          aria-label={chosen.length ? `${label} filter, ${chosen.length} selected` : `${label} filter`}
        >
          <Users size={18} aria-hidden="true" />
          <span>{label}</span>
          {chosen.length ? <span className="person-filter-count">{chosen.length}</span> : null}
          <ChevronDown size={16} aria-hidden="true" className="person-filter-chevron" />
        </PopoverTrigger>
        <PopoverContent
          className={`person-filter-panel${asSheet ? " is-sheet" : ""}`}
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          initialFocus={asSheet ? undefined : "input"}
        >
          {asSheet ? <div className="person-filter-handle" aria-hidden="true" /> : null}
          <div className="person-filter-head">
            <PopoverTitle className="person-filter-title">Filter by {label.toLowerCase()}</PopoverTitle>
            <span className="person-filter-selected-note">
              {chosen.length ? `${chosen.length} selected` : "No one selected"}
            </span>
          </div>
          <div className="person-filter-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder={`Search ${noun === "person" ? "people" : `${noun}s`} by name`}
              aria-label={`Search ${label.toLowerCase()} by name`}
              aria-controls={listId}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>(".person-filter-row")?.focus();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const top = searching ? matches[0] : undefined;
                  if (top) toggle(top.id);
                }
              }}
            />
            {query ? (
              <button
                type="button"
                className="person-filter-search-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X size={16} />
              </button>
            ) : null}
          </div>
          <div className="person-filter-list" id={listId} ref={listRef}>
            {searching ? (
              matches.length ? (
                section(`${plural(matches.length)} match “${query.trim()}”`, matches, "match")
              ) : (
                <p className="person-filter-empty" role="status">
                  No one matches “{query.trim()}”. Check the spelling or try part of a first or last name.
                </p>
              )
            ) : (
              <>
                {section(frequentLabel, frequent, "frequent")}
                {section("Everyone, A–Z", everyone, "all")}
              </>
            )}
          </div>
          <div className="person-filter-foot">
            <button
              type="button"
              className="person-filter-clear"
              onClick={clearAll}
              disabled={!chosen.length}
            >
              Clear all
            </button>
            <button
              type="button"
              className="person-filter-show"
              aria-live="polite"
              onClick={() => setOpen(false)}
            >
              {resultLabel(selected)}
            </button>
          </div>
        </PopoverContent>
      </Popover>
      <ul className="person-filter-chips" aria-label={`Selected ${label.toLowerCase()}`}>
        {chosen.map((person) => (
          <li key={person.id}>
            <button
              type="button"
              className="person-filter-chip"
              aria-label={`Remove ${person.name} from the filter`}
              onClick={() => toggle(person.id)}
            >
              <Avatar name={person.name} color={toneFor(person.id)} small />
              <span>{person.name}</span>
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className="person-filter-clear-all"
            onClick={clearAll}
            disabled={!chosen.length}
          >
            Clear all
          </button>
        </li>
      </ul>
    </div>
  );
}
