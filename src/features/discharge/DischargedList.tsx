/**
 * DischargedList — T456: the archive of discharged people on the
 * Individuals page. Shown only to viewers the database returns discharged
 * people to (agency-wide readers and holders of individuals.discharge).
 * Collapsed by default so the active list stays the page; each row opens the
 * person's read-only chart.
 */
import { useState } from "react";
import { Archive, ChevronDown, ChevronRight } from "lucide-react";
import type { DischargedIndividualView } from "../../data/localApi";
import type { ChartPerson } from "../../navigation/routes";

export function DischargedList({
  people,
  query,
  onOpen,
}: {
  people: readonly DischargedIndividualView[];
  query: string;
  onOpen: (person: ChartPerson) => void;
}) {
  const [open, setOpen] = useState(false);
  if (people.length === 0) return null;
  const needle = query.trim().toLowerCase();
  const shown = people
    .filter((person) => !needle || person.name.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="discharged-list" aria-label="Discharged people">
      <div>
        <button
          type="button"
          className="button discharged-list-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
          {open ? "Hide discharged people" : `Show discharged people (${people.length})`}
        </button>
      </div>
      {open &&
        (shown.length === 0 ? (
          <p className="stack-help">No discharged person matches your search.</p>
        ) : (
          shown.map((person) => (
            <button key={person.id} type="button" className="discharged-row" onClick={() => onOpen({ individualId: person.id })}>
              <span className="discharged-row-main">
                <strong>{person.name}</strong>
                <span>Last lived at {person.site}</span>
                {person.reasonLabel && <span>Reason: {person.reasonLabel}</span>}
              </span>
              <span className="discharged-chip">
                <Archive size={16} aria-hidden="true" /> Discharged — read-only
              </span>
            </button>
          ))
        ))}
    </section>
  );
}
