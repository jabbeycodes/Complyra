/**
 * MobileDischargedList — T538: the phone's "Show discharged people" toggle
 * under the home's Individuals list (the desktop Individuals page has had
 * one since T456). Lists the people whose last home is the one picked in
 * the shell. The workspace only carries discharged people for archive
 * readers (agency-wide readers and holders of individuals.discharge), so
 * house staff never see the toggle. Collapsed by default; each row opens the
 * person's read-only chart.
 */
import { useId, useState } from "react";
import { Archive, ChevronDown, ChevronRight } from "lucide-react";
import { PersonAvatar } from "./MobilePeopleList";
import type { DischargedIndividualView } from "../../data/localApi";

export default function MobileDischargedList({
  people,
  onPick,
}: {
  people: readonly DischargedIndividualView[];
  onPick: (person: DischargedIndividualView) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (people.length === 0) return null;
  const sorted = [...people].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="msh-discharged" aria-label="Discharged people">
      <button
        type="button"
        className="msh-chip-button msh-discharged-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
        {open ? "Hide discharged people" : `Show discharged people (${people.length})`}
      </button>
      {open && (
        <div className="msh-list msh-people-sheet" id={listId}>
          {sorted.map((person) => (
            <button
              key={person.id}
              type="button"
              className="msh-row msh-person-row"
              onClick={() => onPick(person)}
            >
              <PersonAvatar person={person} size={48} />
              <span className="msh-row-main">
                <strong>{person.name}</strong>
                {person.reasonLabel && <small>Reason: {person.reasonLabel}</small>}
                <small className="msh-person-status msh-discharged-chip">
                  <Archive size={14} aria-hidden="true" />
                  Discharged — read-only
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
