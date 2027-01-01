import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Building2, ChevronRight, FileText, Search, Users, X } from "lucide-react";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import type { DirectoryHit } from "../data/search";
import type { Requirement } from "../domain";
import { formatDate } from "../components";
import "./GlobalSearch.css";

type IndividualHit = Extract<DirectoryHit, { kind: "individual" }>;
type StaffHit = Extract<DirectoryHit, { kind: "staff" }>;
type SiteHit = Extract<DirectoryHit, { kind: "site" }>;

/**
 * The topbar global search, on @ui-sdk/react's Command
 * (UI SDK slice 10b). The hand-rolled version was a plain input
 * plus a results div: no listbox semantics, no arrow-key
 * navigation, no aria-expanded/activedescendant wiring. This
 * wrapper keeps the house markup and classes — the Command root
 * IS the `.global-search` container, the panel keeps
 * `.search-results`, headings keep `.search-heading`, and rows
 * render as real buttons — and lets the primitive own the
 * keyboard model.
 *
 * App keeps every piece of state and data: the query, the open
 * flag, the input ref, the hit lists (already scoped and ranked
 * by src/data/search.ts before they arrive here), and the four
 * selection actions arrive as props, with the same bodies the
 * old onClick handlers had.
 *
 * Two contract choices are deliberate:
 *
 * - filter={false}: the documented mode for results filtered
 *   elsewhere. The SDK never re-filters or re-ranks the hits it
 *   is given, so the result set and order stay exactly what
 *   search.ts produced for the caller's scope.
 * - Escape is intercepted. The SDK's Escape clears the query;
 *   the old input's Escape closed the panel and kept the query.
 *   The wrapper vetoes the escape-key query change and closes
 *   the panel instead, reproducing the old transition exactly.
 *
 * Compact form (T583/T584): in the mobile view, and on any phone-wide
 * window, the field is an icon until opened. Open or closed is explicit
 * state, not CSS :focus-within: focus alone never closed it, because a
 * touch browser keeps focus in a field when plain page is tapped, and
 * Escape only reached the primitive while there was a query to clear.
 * It now closes on a picked result, Escape, a tap anywhere else, tabbing
 * out, or its own Close button. While open it takes its own row in the
 * header, so it never covers the bell, its count or the avatar.
 *
 * That row goes away on closing and the page moves up by its height. So a
 * tap on the page only closes the search: a clear layer over the page
 * takes the whole tap, and nothing that moved up under the finger can be
 * pressed by it. Header controls sit above the layer, do not move, and
 * work on the first tap.
 */
const PHONE_BAR = "(max-width: 720px)";

function usePhoneBar(): boolean {
  const [phone, setPhone] = useState(
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_BAR).matches),
  );
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_BAR);
    if (!query) return;
    const read = () => setPhone(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return phone;
}

export default function GlobalSearch({
  inputRef,
  query,
  onQueryChange,
  open,
  onOpenChange,
  directoryHits,
  requirementHits,
  onSelectIndividual,
  onSelectStaff,
  onSelectSite,
  onSelectRequirement,
  mobileView = false,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (next: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Directory hits, pre-scoped and pre-ranked by the caller. */
  directoryHits: DirectoryHit[];
  /** Requirement hits, pre-scoped and pre-ranked by the caller. */
  requirementHits: Requirement[];
  onSelectIndividual: (hit: IndividualHit) => void;
  onSelectStaff: (hit: StaffHit) => void;
  onSelectSite: (hit: SiteHit) => void;
  onSelectRequirement: (hit: Requirement) => void;
  /** The page shows in the mobile view (any window width). */
  mobileView?: boolean;
}) {
  const hitCount = directoryHits.length + requirementHits.length;
  // "shown": each group is capped by the caller, so more may match.
  const countLine =
    hitCount === 0 ? "No matching records" : `${hitCount} ${hitCount === 1 ? "result" : "results"} shown`;
  const individuals = directoryHits.filter(
    (h): h is IndividualHit => h.kind === "individual",
  );
  const staff = directoryHits.filter(
    (h): h is StaffHit => h.kind === "staff",
  );
  const sites = directoryHits.filter((h): h is SiteHit => h.kind === "site");
  const hasHits = directoryHits.length > 0 || requirementHits.length > 0;
  const phoneBar = usePhoneBar();
  const compact = mobileView || phoneBar;
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const openButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef(false);
  const close = () => {
    onOpenChange(false);
    setExpanded(false);
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && rootRef.current?.contains(focused)) focused.blur();
  };
  // Picking a result leaves the field (T584), whichever part holds focus.
  const done = close;
  // Escape and Close put focus back on the search icon, not the page body.
  const closeToIcon = () => {
    returnFocus.current = true;
    close();
  };
  useEffect(() => {
    if (expanded || !returnFocus.current) return;
    returnFocus.current = false;
    openButtonRef.current?.focus();
  }, [expanded]);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!compact || !expanded) return;
    // click, not pointerdown: by then the tap already belongs to the thing
    // that was under the finger, so closing cannot redirect it.
    const onClick = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node | null)) closeRef.current();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [compact, expanded]);
  return (
    <>
    {compact && expanded &&
      createPortal(<div className="global-search-scrim" aria-hidden="true" />, document.body)}
    <Command
      ref={rootRef}
      className="global-search"
      data-compact={compact ? "" : undefined}
      data-expanded={compact && expanded ? "" : undefined}
      onKeyDownCapture={(e) => {
        if (compact && expanded && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeToIcon();
        }
      }}
      filter={false}
      query={query}
      // T665: the kit's own "No results" goes into a region on document.body
      // that nothing clears, so it stayed on every later page and on the
      // signed-out page. The count is announced from inside the search
      // instead (below), and leaves with the panel.
      announcement={() => null}
      onQueryChange={(next, details) => {
        if (details.reason === "escape-key") {
          details.cancel();
          onOpenChange(false);
          return;
        }
        onQueryChange(next);
        if (details.reason === "input-change") {
          onOpenChange(true);
        }
      }}
      onClick={(e) => {
        // A tap on the box focuses the field — but not a tap on a result
        // (T584): that click bubbles here after the result has run, and
        // refocusing kept the phone's expanded search over the header.
        if ((e.target as Element | null)?.closest?.(".search-results")) return;
        inputRef.current?.focus();
      }}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (e.currentTarget.contains(next)) return;
        // Compact: focus going nowhere is a tap (the outside-tap listener
        // decides) or the keyboard being put away; neither closes it here,
        // or the list would vanish under a finger landing on a result.
        if (compact && !next) return;
        onOpenChange(false);
        setExpanded(false);
      }}
    >
      {compact && !expanded ? (
        // Its click reaches the box, which focuses the field and opens it.
        <button ref={openButtonRef} type="button" className="global-search-open" aria-label="Open search">
          <Search size={16} aria-hidden="true" />
        </button>
      ) : (
        <Search size={16} aria-hidden="true" />
      )}
      <CommandInput
        ref={inputRef}
        tabIndex={compact && !expanded ? -1 : undefined}
        placeholder="Search anything…"
        aria-label="Search people, homes, and requirements"
        onFocus={() => {
          setExpanded(true);
          onOpenChange(true);
        }}
      />
      <kbd>⌘ K</kbd>
      {compact && expanded && (
        <button
          type="button"
          className="global-search-close"
          aria-label="Close search"
          onClick={(e) => {
            // The box's own click focuses the field; closing must not.
            e.stopPropagation();
            closeToIcon();
          }}
        >
          <X size={20} aria-hidden="true" />
        </button>
      )}
      {/* T744: said before the results, not after them. It stays mounted
          while the panel comes and goes, so the change is announced; the
          copy at the top of the panel is the one to look at. */}
      <span className="sr-only" role="status">
        {open && query.trim() ? countLine : ""}
      </span>
      {open && query && (
        <div className="search-results">
          {hasHits && (
            <p className="search-count" aria-hidden="true">
              {countLine}
            </p>
          )}
          <CommandList>
              {individuals.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="search-heading">
                    Individuals
                  </CommandGroupLabel>
                  {individuals.map((h) => (
                    <CommandItem
                      key={`individual-${h.id}`}
                      value={`individual-${h.id}`}
                      render={<button type="button" />}
                      onSelect={() => {
                        onSelectIndividual(h);
                        done();
                      }}
                    >
                      <Users size={17} />
                      <span>
                        <strong>{h.label ?? h.name}</strong>
                        <small>{h.site}</small>
                      </span>
                      <ChevronRight size={15} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {staff.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="search-heading">
                    Staff
                  </CommandGroupLabel>
                  {staff.map((h) => (
                    <CommandItem
                      key={`staff-${h.id}`}
                      value={`staff-${h.id}`}
                      render={<button type="button" />}
                      onSelect={() => {
                        onSelectStaff(h);
                        done();
                      }}
                    >
                      <Users size={17} />
                      <span>
                        <strong>{h.name}</strong>
                        <small>{`${h.role}, ${h.site}`}</small>
                      </span>
                      <ChevronRight size={15} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {sites.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="search-heading">
                    Homes
                  </CommandGroupLabel>
                  {sites.map((h) => (
                    <CommandItem
                      key={`site-${h.id}`}
                      value={`site-${h.id}`}
                      render={<button type="button" />}
                      onSelect={() => {
                        onSelectSite(h);
                        done();
                      }}
                    >
                      <Building2 size={17} />
                      <span>
                        <strong>{h.name}</strong>
                        <small>Home</small>
                      </span>
                      <ChevronRight size={15} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {requirementHits.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="search-heading">
                    Requirements and records
                  </CommandGroupLabel>
                  {requirementHits.map((r) => (
                    <CommandItem
                      key={r.id}
                      value={`requirement-${r.id}`}
                      render={<button type="button" />}
                      onSelect={() => {
                        onSelectRequirement(r);
                        done();
                      }}
                    >
                      <FileText size={17} />
                      <span>
                        <strong>{r.title}</strong>
                        <small>
                          {r.person}, {r.site}
                        </small>
                        <small className="search-meta">
                          {r.category}, {r.status}, due {formatDate(r.due)}, page {r.page}
                        </small>
                      </span>
                      <ChevronRight size={15} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
          </CommandList>
          {!hasHits && (
            // Not CommandEmpty: its fixed role="status" would say this twice,
            // once here and once from the status line above.
            <div data-slot="command-empty">
              No matching records. Try a name or site.
            </div>
          )}
        </div>
      )}
    </Command>
    </>
  );
}
