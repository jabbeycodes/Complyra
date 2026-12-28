/**
 * T732: what the person is printing for, kept while they move around.
 *
 * The Report Library, the phone's library and the chart's print buttons each
 * held their own home, Individual and month, and forgot them on the way out.
 * They now read and write this one record:
 *   - `shared` reaches every report. `own` is a desktop report changed on its
 *     own; it wins for that report until the same shared choice moves again;
 *   - "" means not chosen, so each report opens on its usual start;
 *   - it ends with "Clear choices", sign-out, or 12 hours, and nothing else.
 *
 * Like message drafts it lives in this tab's sessionStorage, keyed by agency
 * and person. Only record ids and dates are kept, never a name.
 */
import { centralTodayIso } from "./menuRecords";

export interface PrintFields {
  siteId: string;
  individualId: string;
  monthKey: string;
  from: string;
  to: string;
}

export interface PrintChoicesState {
  shared: PrintFields;
  own: Record<string, Partial<PrintFields>>;
  /** The report group shown on the full page ("" = all). */
  group: string;
  /** The report open on the phone ("" = none). */
  openReport: string;
}

type Owner = { agencyId: string; userId: string };
type Person = { id: string; siteId: string };
type Scope = { sites: { id: string }[]; individuals: Person[] };

export const PRINT_CHOICES_KEY_PREFIX = "complyrer.printChoices:";
export const PRINT_CHOICES_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const NOTHING: PrintFields = { siteId: "", individualId: "", monthKey: "", from: "", to: "" };
const FIELDS = Object.keys(NOTHING) as (keyof PrintFields)[];
const PATTERNS: Partial<Record<keyof PrintFields, RegExp>> = {
  monthKey: /^\d{4}-\d{2}$/, from: /^\d{4}-\d{2}-\d{2}$/, to: /^\d{4}-\d{2}-\d{2}$/,
};
const memory = new Map<string, string>();

export const noPrintChoices = (): PrintChoicesState => ({ shared: { ...NOTHING }, own: {}, group: "", openReport: "" });

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

const keyFor = (owner: Owner) =>
  `${PRINT_CHOICES_KEY_PREFIX}${encodeURIComponent(owner.agencyId)}:${encodeURIComponent(owner.userId)}`;

function fieldsFrom(value: unknown): Partial<PrintFields> {
  const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out: Partial<PrintFields> = {};
  for (const field of FIELDS) {
    const found = row[field];
    if (typeof found === "string" && (!found || !PATTERNS[field] || PATTERNS[field].test(found))) out[field] = found;
  }
  return out;
}

export function readPrintChoices(owner: Owner | null | undefined, now = Date.now()): PrintChoicesState {
  if (!owner) return noPrintChoices();
  try {
    const raw = memory.get(keyFor(owner)) ?? store()?.getItem(keyFor(owner));
    const saved = JSON.parse(raw ?? "null") as (Partial<PrintChoicesState> & { savedAt?: number }) | null;
    if (!saved || typeof saved.savedAt !== "number" || now - saved.savedAt > PRINT_CHOICES_MAX_AGE_MS) return noPrintChoices();
    return {
      shared: { ...NOTHING, ...fieldsFrom(saved.shared) },
      own: Object.fromEntries(Object.entries(saved.own ?? {}).map(([id, value]) => [id, fieldsFrom(value)])),
      group: typeof saved.group === "string" ? saved.group : "",
      openReport: typeof saved.openReport === "string" ? saved.openReport : "",
    };
  } catch {
    return noPrintChoices();
  }
}

export function writePrintChoices(owner: Owner | null | undefined, state: PrintChoicesState, now = Date.now()): void {
  if (!owner) return;
  const value = JSON.stringify({ ...state, savedAt: now });
  try {
    const target = store();
    if (target) {
      target.setItem(keyFor(owner), value);
      memory.delete(keyFor(owner));
      return;
    }
  } catch {
    // Storage refused the write: keep it for this page instead.
  }
  memory.set(keyFor(owner), value);
}

/** Sign-out and session end: nothing is left for the next person on this device. */
export function clearAllPrintChoices(): void {
  memory.clear();
  try {
    const target = store();
    if (!target) return;
    for (const key of Object.keys(target)) if (key.startsWith(PRINT_CHOICES_KEY_PREFIX)) target.removeItem(key);
  } catch {
    // Storage unavailable: there was nothing to forget.
  }
}

/** A person brings their home with them; a home lets go of a person who does not live there. */
function withConsequences(patch: Partial<PrintFields>, current: PrintFields, people: Person[]): Partial<PrintFields> {
  if (patch.individualId) {
    const siteId = people.find((person) => person.id === patch.individualId)?.siteId;
    return siteId ? { ...patch, siteId } : patch;
  }
  if (patch.siteId !== undefined && patch.individualId === undefined) {
    const person = people.find((row) => row.id === current.individualId);
    if (!patch.siteId || person?.siteId !== patch.siteId) return { ...patch, individualId: "" };
  }
  return patch;
}

/** A choice for every report, or for one report alone when `reportId` is given. */
export function choosePrint(
  state: PrintChoicesState, patch: Partial<PrintFields>, people: Person[], reportId?: string,
): PrintChoicesState {
  if (reportId) {
    const mine = state.own[reportId] ?? {};
    const changed = withConsequences(patch, { ...state.shared, ...mine }, people);
    return { ...state, own: { ...state.own, [reportId]: { ...mine, ...changed } } };
  }
  const changed = withConsequences(patch, state.shared, people);
  const own = Object.fromEntries(Object.entries(state.own).map(([id, mine]) => [
    id, Object.fromEntries(Object.entries(mine).filter(([field]) => !(field in changed))),
  ]));
  return { ...state, own, shared: { ...state.shared, ...changed } };
}

export const clearPrintFields = (state: PrintChoicesState): PrintChoicesState =>
  ({ ...state, shared: { ...NOTHING }, own: {} });

export const hasPrintFields = (state: PrintChoicesState): boolean =>
  [state.shared, ...Object.values(state.own)].some((fields) => Object.values(fields).some(Boolean));

/** Drops a home or person this account can no longer see, and follows a person who moved. */
export function visiblePrintChoices(state: PrintChoicesState, scope: Scope): PrintChoicesState {
  const settle = <T extends Partial<PrintFields>>(fields: T): T => {
    const person = scope.individuals.find((row) => row.id === fields.individualId);
    const out = { ...fields };
    if (fields.individualId && !person) out.individualId = "";
    if (person && fields.siteId !== undefined) out.siteId = person.siteId;
    if (out.siteId && !scope.sites.some((site) => site.id === out.siteId)) out.siteId = "";
    return out;
  };
  return {
    ...state,
    shared: settle(state.shared),
    own: Object.fromEntries(Object.entries(state.own).map(([id, fields]) => [id, settle(fields)])),
  };
}

/** Records a choice made outside the library (the chart, a home's page). */
export function rememberPrint(owner: Owner | null | undefined, patch: Partial<PrintFields>, people: Person[]): void {
  writePrintChoices(owner, choosePrint(readPrintChoices(owner), patch, people));
}

function daysBefore(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** What one report's fields show: its own choice, then the shared one, then its usual start. */
export function printFieldsFor(
  def: { id: string; scopes: string[] }, state: PrintChoicesState, scope: Scope, today = centralTodayIso(),
): PrintFields {
  const mine = { ...state.shared, ...state.own[def.id] };
  const siteId = mine.siteId || (def.scopes.includes("agency") ? "" : (scope.sites[0]?.id ?? ""));
  const people = scope.individuals.filter((person) => !siteId || person.siteId === siteId);
  return {
    siteId,
    individualId: people.some((person) => person.id === mine.individualId) ? mine.individualId : (people[0]?.id ?? ""),
    monthKey: mine.monthKey || today.slice(0, 7),
    from: mine.from || daysBefore(today, 13),
    to: mine.to || today,
  };
}
