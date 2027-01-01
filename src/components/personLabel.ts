import { formatDateLong } from "../components";

/** What tells two people apart. Individuals have the first and fourth; staff the second and last. */
export interface LabelPerson {
  id: string;
  name: string;
  dateOfBirth?: string;
  role?: string;
  site?: string | null;
  profile?: { dmhId?: string } | null;
  email?: string;
}

type Detail = "dateOfBirth" | "role" | "site" | "dmhId" | "email";
/** Most useful first. */
const DETAILS: [Detail, (p: LabelPerson) => string][] = [
  ["dateOfBirth", (p) => (p.dateOfBirth ? `born ${formatDateLong(p.dateOfBirth)}` : "")],
  ["role", (p) => p.role ?? ""],
  ["site", (p) => p.site ?? ""],
  ["dmhId", (p) => (p.profile?.dmhId ? `DMH ID ${p.profile.dmhId}` : "")],
  ["email", (p) => p.email ?? ""],
];
const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A person's name for a list they are picked from. When someone else in that
 * list has the same name, an Individual's birth date is added (then the house,
 * then the DMH ID, if still shared); for staff, their role (then the house,
 * then the email). `shown` names details the line already says elsewhere.
 * Display only: always match people by ID.
 */
export function personLabel(
  person: LabelPerson,
  people: readonly LabelPerson[],
  shown: readonly Detail[] = [],
): string {
  let same = people.filter((p) => p.id !== person.id && key(p.name) === key(person.name));
  let label = person.name;
  for (const [detail, read] of DETAILS) {
    const mine = read(person);
    if (!same.length) break;
    if (!mine) continue;
    if (!shown.includes(detail)) label += ` · ${mine}`;
    same = same.filter((p) => read(p) === mine);
  }
  return label;
}

/** The same label for a row that carries only an ID and a name; `people` holds the rest, where it is readable. */
export function personLabelById(id: string, name: string, people: readonly LabelPerson[] = []): string {
  const known = people.find((p) => p.id === id);
  return known ? personLabel(known, people) : name;
}

/** Someone offered in a search box: `label` is the line that says which one they are. */
export interface PersonChoice {
  id: string;
  name: string;
  label: string;
}

/**
 * What a search box now holds. A line that is one person's label is that
 * person, by ID. Anything else is a typed search. If two people still share a
 * whole line, picking it searches their name, so neither is guessed.
 */
export function pickedPerson(choices: readonly PersonChoice[], text: string): { text: string; id: string | null } {
  const hits = choices.filter((p) => p.label === text);
  if (hits.length > 1) return { text: hits[0].name, id: null };
  return { text, id: hits[0]?.id ?? null };
}
