/**
 * Staff evidence behind the DMH readiness checks (audit item C1).
 *
 * The server (public.readiness_evidence) returns the records the viewer may
 * read, limited to their homes, with a state for each source. A denied,
 * failed or empty source is never a pass: it evaluates to "unknown", which
 * the page shows as "Not evaluated".
 */

export type ReadinessItemStatus = "met" | "at-risk" | "unmet" | "unknown";
export type ReadinessSourceState = "ok" | "not_connected" | "not_permitted" | "failed";
export type ReadinessRecordKind = "certificate" | "training";

export interface ReadinessStaffRef {
  userId: string;
  name: string;
  roleKey: string;
}

export interface ReadinessRecord {
  userId: string;
  /** Certificate name or training topic id. */
  recordKey: string;
  recordedOn: string;
  expiresOn: string | null;
}

/** An agency readiness requirement mapped to a DMH check. */
export interface ReadinessMapping {
  id: string;
  label: string;
  kind: "certificate" | "training" | "document" | "acknowledgment";
  key: string;
  /** Any of these record names satisfies the requirement; empty means the key. */
  recordKeys: string[];
  dmhRequirementId: string;
  dueEveryDays: number | null;
  /** Empty means all staff. */
  requiredRoleKeys: string[];
}

export interface ReadinessSources {
  staff: ReadinessStaffRef[];
  requirements: ReadinessMapping[];
  certificates: { state: ReadinessSourceState; records: ReadinessRecord[] };
  trainings: { state: ReadinessSourceState; records: ReadinessRecord[] };
  eventReports: { state: ReadinessSourceState; count: number };
}

export interface ReadinessSettings {
  coveragePercent: number;
  atRiskDays: number;
  missingStaffRecords: "not_evaluated" | "unmet";
}

/** Platform defaults; each agency can change them (RULE_CATALOG, "audit"). */
export const DEFAULT_READINESS_SETTINGS: ReadinessSettings = {
  coveragePercent: 75,
  atRiskDays: 30,
  missingStaffRecords: "not_evaluated",
};

/** The DMH checks that stored staff records can answer. */
export const STAFF_RECORD_CHECKS: Record<
  string,
  { kind: ReadinessRecordKind; label: string; canProveMet: boolean; notRecorded: string }
> = {
  "first-aid-cpr-biennial": {
    kind: "certificate",
    label: "First Aid/CPR",
    canProveMet: true,
    notRecorded: "Trainer approval and the competency demonstration are not checked.",
  },
  "abuse-neglect-training-annual": {
    kind: "training",
    label: "Abuse/neglect training",
    canProveMet: true,
    notRecorded: "First contact dates are not recorded, so training before first contact is not checked.",
  },
  "hipaa-training-annual": {
    kind: "training",
    label: "HIPAA training",
    canProveMet: true,
    notRecorded: "The written HIPAA policy is not checked.",
  },
  "event-reporting-training": {
    kind: "training",
    label: "Event-reporting training",
    canProveMet: true,
    notRecorded: "The initial training date is not checked.",
  },
  "med-aide-16-hour-course": {
    kind: "certificate",
    label: "Medication aide certificate",
    canProveMet: false,
    notRecorded: "16-hour course and retraining records are not stored.",
  },
};

export function failedReadinessSources(): ReadinessSources {
  return {
    staff: [],
    requirements: [],
    certificates: { state: "failed", records: [] },
    trainings: { state: "failed", records: [] },
    eventReports: { state: "failed", count: 0 },
  };
}

export function sourceStateDetail(state: Exclude<ReadinessSourceState, "ok">): string {
  if (state === "not_permitted") return "You don't have permission to read these records.";
  if (state === "failed") return "These records could not be loaded.";
  return "Complyrer does not store these records yet.";
}

const norm = (value: string) => value.trim().toLowerCase();

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Last day a record counts, or null when nothing says when it lapses. */
function currentThrough(record: ReadinessRecord, dueEveryDays: number | null): string | null {
  const ends = [
    record.expiresOn?.slice(0, 10) ?? null,
    dueEveryDays != null ? addDays(record.recordedOn, dueEveryDays) : null,
  ].filter((value): value is string => Boolean(value));
  return ends.sort()[0] ?? null;
}

export function evaluateStaffCheck(
  requirementId: string,
  sources: ReadinessSources | null,
  settings: ReadinessSettings,
  today: string,
): { status: ReadinessItemStatus; detail: string } {
  const check = STAFF_RECORD_CHECKS[requirementId];
  if (!check || !sources) return { status: "unknown", detail: sourceStateDetail("not_connected") };
  const source = check.kind === "certificate" ? sources.certificates : sources.trainings;
  if (source.state !== "ok") return { status: "unknown", detail: sourceStateDetail(source.state) };

  const mappings = sources.requirements.filter(
    (row) => row.dmhRequirementId === requirementId && row.kind === check.kind,
  );
  if (mappings.length === 0)
    return {
      status: "unknown",
      detail: `No ${check.kind} requirement is mapped to this check. Map one in Employee Hub, Team Compliance.`,
    };

  const horizon = addDays(today, settings.atRiskDays);
  const lapsed = new Set<string>();
  const dueSoon = new Set<string>();
  const missing = new Set<string>();
  let required = 0;
  let onFile = 0;
  for (const mapping of mappings) {
    const accepted = new Set((mapping.recordKeys.length ? mapping.recordKeys : [mapping.key]).map(norm));
    for (const person of sources.staff) {
      if (mapping.requiredRoleKeys.length && !mapping.requiredRoleKeys.includes(person.roleKey)) continue;
      required += 1;
      const through = source.records
        .filter((r) => r.userId === person.userId && accepted.has(norm(r.recordKey)) && r.recordedOn.slice(0, 10) <= today)
        .map((r) => currentThrough(r, mapping.dueEveryDays))
        .filter((value): value is string => value !== null)
        .sort()
        .at(-1);
      if (!through) {
        missing.add(person.name);
        continue;
      }
      onFile += 1;
      if (through < today) lapsed.add(person.name);
      else if (through <= horizon) dueSoon.add(person.name);
    }
  }
  const names = (set: Set<string>) => [...set].join(", ");
  if (required === 0) return { status: "unknown", detail: "No staff in your scope need this record." };
  if (lapsed.size > 0) return { status: "unmet", detail: `Lapsed for ${names(lapsed)}.` };
  if (!check.canProveMet)
    return { status: "unknown", detail: `No lapsed certificate found (${onFile} of ${required} on file). ${check.notRecorded}` };
  if (missing.size > 0 && settings.missingStaffRecords === "unmet")
    return { status: "unmet", detail: `No record on file for ${names(missing)}.` };
  if (dueSoon.size > 0)
    return { status: "at-risk", detail: `Renewal due soon for ${names(dueSoon)} (${onFile} of ${required} on file). ${check.notRecorded}` };
  if (missing.size > 0)
    return { status: "unknown", detail: `${onFile} of ${required} on file. ${check.notRecorded}` };
  return { status: "met", detail: `${onFile} of ${required} on file and current. ${check.notRecorded}` };
}

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
const rows = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(obj) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

function stateOf(value: unknown): ReadinessSourceState {
  return value === "ok" || value === "not_connected" || value === "not_permitted" ? value : "failed";
}

function recordSource(value: unknown): { state: ReadinessSourceState; records: ReadinessRecord[] } {
  const source = obj(value);
  return {
    state: stateOf(source.state),
    records: rows(source.records).map((row) => ({
      userId: String(row.user_id),
      recordKey: String(row.record_key ?? ""),
      recordedOn: String(row.recorded_on ?? ""),
      expiresOn: row.expires_on == null ? null : String(row.expires_on),
    })),
  };
}

/** public.readiness_evidence payload; anything malformed reads as failed. */
export function mapReadinessSources(value: unknown): ReadinessSources {
  const raw = obj(value);
  const events = obj(raw.event_reports);
  return {
    staff: rows(raw.staff).map((row) => ({
      userId: String(row.user_id),
      name: String(row.name ?? "Unknown staff"),
      roleKey: String(row.role_key ?? ""),
    })),
    requirements: rows(raw.requirements).map((row) => ({
      id: String(row.id),
      label: String(row.label ?? ""),
      kind: row.kind as ReadinessMapping["kind"],
      key: String(row.key ?? ""),
      recordKeys: strings(row.record_keys),
      dmhRequirementId: String(row.dmh_requirement_id ?? ""),
      dueEveryDays: row.due_every_days == null ? null : Number(row.due_every_days),
      requiredRoleKeys: strings(row.required_role_keys),
    })),
    certificates: recordSource(raw.certificates),
    trainings: recordSource(raw.trainings),
    eventReports: { state: stateOf(events.state), count: Number(events.count ?? 0) },
  };
}
