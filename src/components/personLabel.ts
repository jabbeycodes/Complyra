import { formatDateLong } from "../components";

/** What tells two people apart, most useful first. */
export interface LabelPerson {
  id: string;
  name: string;
  dateOfBirth?: string;
  site?: string;
  profile?: { dmhId?: string } | null;
}

const DETAILS: ((p: LabelPerson) => string)[] = [
  (p) => (p.dateOfBirth ? `born ${formatDateLong(p.dateOfBirth)}` : ""),
  (p) => p.site ?? "",
  (p) => (p.profile?.dmhId ? `DMH ID ${p.profile.dmhId}` : ""),
];
const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * An Individual's name for a list they are picked from. When someone else in
 * that list has the same name, the birth date is added (then the house, then
 * the DMH ID, if still shared). Display only: always match people by ID.
 */
export function personLabel(person: LabelPerson, people: readonly LabelPerson[]): string {
  let same = people.filter((p) => p.id !== person.id && key(p.name) === key(person.name));
  let label = person.name;
  for (const detail of DETAILS) {
    const mine = detail(person);
    if (!same.length) break;
    if (!mine) continue;
    label += ` · ${mine}`;
    same = same.filter((p) => detail(p) === mine);
  }
  return label;
}
