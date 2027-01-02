import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RULE_BY_KEY,
  RULE_CATALOG,
  describePickupHours,
  overtimeFlagHours,
  cpiPbsDueOn,
  furthestReminderDay,
  latenessStanding,
  operatingRulesFrom,
  reminderBand,
  overtimeLinesFrom,
  resolveRule,
  formatRuleValue,
  parseRuleInput,
  validateRuleValue,
  type RuleDefinition,
  type RuleValue,
  type RuleValueRow,
} from "./rules";
import { gerDeadlines, gerDeadlineStamps, gerOverdueText, deriveGerResolutionDisplay } from "./ger";
import { LocalRulesStore, type LocalRulesActor } from "./rulesStore";

const migrationDir = join(dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");
const migration = readFileSync(join(migrationDir, "20260926120000_rule_settings.sql"), "utf8");
const consultationMigration = readFileSync(
  join(migrationDir, "20261201130000_appointment_consultations.sql"),
  "utf8",
);
const graceMigration = readFileSync(join(migrationDir, "20261025130000_note_grace_five_minutes.sql"), "utf8");

const settingsMigration = readFileSync(
  join(migrationDir, "20261204235000_agency_operational_settings.sql"),
  "utf8",
);

/** D55: relabels the two training-hours rules as a reference figure. */
const d55Migration = readFileSync(
  join(migrationDir, "20261214120000_d55_training_hours_not_a_gate.sql"),
  "utf8",
);
function d55Relabel(key: string): { label: string; help: string } | null {
  const m = d55Migration.match(
    new RegExp(`set label = '((?:[^']|'')*)',\\s*help = '((?:[^']|'')*)'\\s*where key = '${key.replace(/\./g, "\\.")}'`),
  );
  return m ? { label: m[1].replace(/''/g, "'"), help: m[2].replace(/''/g, "'") } : null;
}

interface SeedRow {
  key: string;
  category: string;
  label: string;
  help: string;
  valueType: string;
  unit: string;
  platformDefault: RuleValue;
  min: number | undefined;
  max: number | undefined;
  allowedValues: string[];
  siteAdjustable: boolean;
  defaultLock: string;
  sortOrder: number;
}

function parseDefault(raw: string, valueType: string): RuleValue {
  const text = raw.replace(/''/g, "'");
  if (valueType === "boolean") return text === "true";
  if (valueType === "number_list") return JSON.parse(text) as number[];
  if (valueType === "enum" || valueType === "text" || valueType === "date") return JSON.parse(text) as string;
  return Number(text);
}

/** Later migrations that add rule definitions with the same row format. */
const laterRuleMigrations = [
  "20261201180000_physician_order_reminders.sql",
  "20261203150000_points_ledger.sql",
  "20261203170000_readiness_evidence.sql",
  "20261204120000_individual_photos.sql",
  "20261204235000_agency_operational_settings.sql",
  "20261206150000_in_home_training_readiness.sql",
].map((name) =>
  readFileSync(join(migrationDir, name), "utf8"),
);

/** The SQL seed is the other copy of RULE_CATALOG. This keeps them from drifting. */
function seedRows(): SeedRow[] {
  return [migration, consultationMigration, ...laterRuleMigrations].flatMap(seedRowsIn);
}

function seedRowsIn(sqlText: string): SeedRow[] {
  const insertAt = sqlText.indexOf("insert into public.rule_definitions");
  if (insertAt < 0) return [];
  const values = sqlText.slice(insertAt).split("values\n", 2)[1]?.split("\n\n--", 1)[0] ?? "";
  const row =
    /\('([^']+)', '([^']+)', '((?:[^']|'')*)', '((?:[^']|'')*)', '([^']+)', '((?:[^']|'')*)', '((?:[^']|'')*)', (null|-?\d+(?:\.\d+)?), (null|-?\d+(?:\.\d+)?), '\{([^}]*)\}', (true|false), '(operator|agency)', (\d+)\)/g;
  return [...values.matchAll(row)].map((m) => ({
    key: m[1],
    category: m[2],
    label: m[3].replace(/''/g, "'"),
    help: m[4].replace(/''/g, "'"),
    valueType: m[5],
    unit: m[6].replace(/''/g, "'"),
    platformDefault: parseDefault(m[7], m[5]),
    min: m[8] === "null" ? undefined : Number(m[8]),
    max: m[9] === "null" ? undefined : Number(m[9]),
    allowedValues: m[10] ? m[10].split(",") : [],
    siteAdjustable: m[11] === "true",
    defaultLock: m[12],
    sortOrder: Number(m[13]),
  }));
}

function row(partial: Partial<RuleValueRow> & Pick<RuleValueRow, "key" | "value">): RuleValueRow {
  return {
    id: partial.id ?? "rv-1",
    seq: partial.seq ?? 0,
    agencyId: partial.agencyId ?? "agency-1",
    siteId: partial.siteId ?? null,
    key: partial.key,
    value: partial.value,
    clearsValue: partial.clearsValue ?? false,
    lock: partial.lock ?? null,
    effectiveFrom: partial.effectiveFrom ?? "2026-09-01T00:00:00.000Z",
    reason: partial.reason ?? "test",
    setByName: partial.setByName ?? "Operator",
    setAsOperator: partial.setAsOperator ?? true,
    createdAt: partial.createdAt ?? partial.effectiveFrom ?? "2026-09-01T00:00:00.000Z",
  };
}

test("the TypeScript catalog matches the SQL seed", () => {
  const seeded = seedRows().map((row) => {
    const relabel = d55Relabel(row.key);
    if (relabel) return { ...row, ...relabel };
    if (row.key !== "documentation.note_grace_minutes") return row;
    const help = graceMigration.match(/help = '([^']*(?:''[^']*)*)'/)?.[1]?.replace(/''/g, "'");
    const next = settingsMigration.match(
      /platform_default = '(\d+)'::jsonb, min_value = (\d+), max_value = (\d+), default_lock = '(\w+)'/,
    );
    assert.ok(help && next, "the later migrations set the note grace wording, default, range and lock");
    return {
      ...row,
      help,
      platformDefault: Number(next[1]),
      min: Number(next[2]),
      max: Number(next[3]),
      defaultLock: next[4],
    };
  });
  assert.equal(seeded.length, RULE_CATALOG.length, "every catalog row is in the migration");
  for (const definition of RULE_CATALOG) {
    const sql = seeded.find((s) => s.key === definition.key);
    assert.ok(sql, definition.key);
    assert.equal(sql.category, definition.category);
    assert.equal(sql.label, definition.label);
    assert.equal(sql.help, definition.help);
    assert.equal(sql.valueType, definition.valueType);
    assert.equal(sql.unit, definition.unit);
    assert.deepEqual(sql.platformDefault, definition.platformDefault);
    assert.equal(sql.min, definition.min);
    assert.equal(sql.max, definition.max);
    assert.deepEqual(sql.allowedValues, definition.allowedValues ?? []);
    assert.equal(sql.siteAdjustable, definition.siteAdjustable);
    assert.equal(sql.defaultLock, definition.defaultLock);
    assert.equal(sql.sortOrder, definition.sortOrder);
  }
});

test("a setting resolves site, then agency, then the platform default", () => {
  const rows = [
    row({ key: "overtime.weekly_limit_hours", value: 45, effectiveFrom: "2026-09-01T00:00:00.000Z" }),
    row({
      id: "rv-site",
      key: "overtime.weekly_limit_hours",
      value: 48,
      siteId: "site-1",
      effectiveFrom: "2026-09-10T00:00:00.000Z",
    }),
  ];
  const at = new Date("2026-09-20T00:00:00.000Z");
  assert.equal(resolveRule(rows, "overtime.weekly_limit_hours", { agencyId: "agency-1", at }).value, 45);
  assert.equal(resolveRule(rows, "overtime.weekly_limit_hours", { agencyId: "agency-1", siteId: "site-1", at }).value, 48);
  assert.equal(resolveRule(rows, "overtime.weekly_limit_hours", { agencyId: "other", at }).value, 40);
  assert.equal(
    resolveRule(rows, "overtime.weekly_limit_hours", { agencyId: "agency-1", at: new Date("2026-08-01T00:00:00.000Z") }).value,
    40,
  );
});

test("the newest change wins even when an older row carries a higher sequence", () => {
  // Rows saved before seq existed are numbered in storage order, not save order.
  const key = "overtime.weekly_limit_hours";
  const older = { effectiveFrom: "2026-09-01T00:00:00.000Z", createdAt: "2026-08-01T00:00:00.000Z", seq: 9 };
  const newer = { effectiveFrom: "2026-09-01T00:00:00.000Z", createdAt: "2026-08-02T00:00:00.000Z", seq: 2 };
  const resolved = resolveRule(
    [
      row({ id: "old", key, value: 45, lock: "agency", ...older }),
      row({ id: "new", key, value: 48, lock: "operator", ...newer }),
    ],
    key,
    { agencyId: "agency-1", at: new Date("2026-09-20T00:00:00.000Z") },
  );
  assert.equal(resolved.value, 48);
  assert.equal(resolved.lock, "operator");
});

test("a clear row returns a setting to the platform default", () => {
  const key = "overtime.weekly_limit_hours";
  const at = new Date("2026-09-20T00:00:00.000Z");
  const rows = [
    row({ key, value: 45, effectiveFrom: "2026-09-01T00:00:00.000Z" }),
    row({
      id: "rv-clear",
      key,
      value: null,
      clearsValue: true,
      effectiveFrom: "2026-09-10T00:00:00.000Z",
      createdAt: "2026-09-10T00:00:00.000Z",
    }),
  ];
  const resolved = resolveRule(rows, key, { agencyId: "agency-1", at });
  assert.equal(resolved.value, 40);
  assert.equal(resolved.source, "default");
  // A value set after the clear wins again.
  const after = [...rows, row({ id: "rv-again", key, value: 48, effectiveFrom: "2026-09-15T00:00:00.000Z", createdAt: "2026-09-15T00:00:00.000Z" })];
  assert.equal(resolveRule(after, key, { agencyId: "agency-1", at }).value, 48);
  // A site clear falls back to the agency value, not the platform default.
  const siteRows = [
    row({ key, value: 45, effectiveFrom: "2026-09-01T00:00:00.000Z" }),
    row({ id: "rv-site-set", key, value: 48, siteId: "site-1", effectiveFrom: "2026-09-05T00:00:00.000Z", createdAt: "2026-09-05T00:00:00.000Z" }),
    row({ id: "rv-site-clear", key, value: null, clearsValue: true, siteId: "site-1", effectiveFrom: "2026-09-10T00:00:00.000Z", createdAt: "2026-09-10T00:00:00.000Z" }),
  ];
  const siteResolved = resolveRule(siteRows, key, { agencyId: "agency-1", siteId: "site-1", at });
  assert.equal(siteResolved.value, 45);
  assert.equal(siteResolved.source, "agency");
});

test("resetting an override makes a later platform-default change effective", async () => {
  const agencyId = "agency-reset-test";
  const actor: LocalRulesActor = {
    userId: "op",
    fullName: "Olive Operator",
    isOperator: true,
    adminOfAgencyId: null,
    memberOfAgencyIds: [agencyId],
  };
  let tick = Date.parse("2026-09-25T12:00:00.000Z");
  const store = new LocalRulesStore(actor, () => new Date((tick += 60_000)));
  const key = "overtime.weekly_limit_hours";
  const effective = () => store.effectiveNow(agencyId).find((r) => r.key === key)!;

  await store.setRule({ agencyId, key, value: 45, reason: "Agency contract allows 45" });
  assert.equal(effective().value, 45);
  assert.equal(effective().source, "agency");

  // The reset writes a clear, never the default as a value.
  await store.setRule({ agencyId, key, value: null, clearValue: true, reason: "Back to the platform default" });
  const history = await store.history(agencyId);
  const latest = history.filter((h) => h.key === key)[0];
  assert.equal(latest.clearsValue, true);
  assert.equal(latest.value, null);
  assert.equal(effective().value, 40);
  assert.equal(effective().source, "default");

  // When Complyrer later changes the platform default, the agency follows it.
  const definition = RULE_BY_KEY.get(key)!;
  const original = definition.platformDefault;
  try {
    definition.platformDefault = 50;
    assert.equal(effective().value, 50);
    assert.equal(effective().source, "default");
  } finally {
    definition.platformDefault = original;
  }
  assert.equal(effective().value, 40);
});

test("a reset leaves the lock alone unless the same save changes it", async () => {
  const agencyId = "agency-reset-lock-test";
  const actor: LocalRulesActor = {
    userId: "op",
    fullName: "Olive Operator",
    isOperator: true,
    adminOfAgencyId: null,
    memberOfAgencyIds: [agencyId],
  };
  let tick = Date.parse("2026-09-25T12:00:00.000Z");
  const store = new LocalRulesStore(actor, () => new Date((tick += 60_000)));
  const key = "overtime.weekly_limit_hours";
  const effective = () => store.effectiveNow(agencyId).find((r) => r.key === key)!;

  await store.setRule({ agencyId, key, value: 45, lock: "agency", reason: "Contract, agency may adjust" });
  assert.equal(effective().lock, "agency");
  await store.setRule({ agencyId, key, value: null, clearValue: true, reason: "Back to the platform default" });
  assert.equal(effective().value, 40);
  assert.equal(effective().lock, "agency", "the reset did not touch the lock");

  await assert.rejects(
    store.setRule({ agencyId, key, value: 45, clearValue: true, reason: "Both at once" }),
    /can't also set a value/,
  );
  await assert.rejects(
    store.setRule({ agencyId, key, value: null, reason: "Nothing at all" }),
    /Nothing to change/,
  );
});

test("overtime lines fall back to the platform defaults", () => {
  const lines = overtimeLinesFrom([]);
  assert.deepEqual(lines, { weeklyLimitHours: 40, toleranceHours: 1, approachingHours: 36, weekStartsOn: "sunday" });
  assert.equal(overtimeFlagHours(lines), 41);
  assert.match(describePickupHours(lines), /anything past 41 hours needs/);
  assert.match(describePickupHours({ ...lines, weekStartsOn: "monday", weeklyLimitHours: 45 }), /Monday–Sunday/);
  assert.match(describePickupHours({ ...lines, weekStartsOn: "monday", weeklyLimitHours: 45 }), /past 46 hours/);
});

test("an agency administrator cannot change a locked setting", async () => {
  const actor: LocalRulesActor = {
    userId: "admin",
    fullName: "Ada Admin",
    isOperator: false,
    adminOfAgencyId: "agency-rules-test",
    memberOfAgencyIds: ["agency-rules-test"],
  };
  const store = new LocalRulesStore(actor, () => new Date("2026-09-25T12:00:00.000Z"));
  await assert.rejects(
    store.setRule({ agencyId: "agency-rules-test", key: "overtime.weekly_limit_hours", value: 45, reason: "Contract" }),
    /locked by Complyrer/,
  );
  await store.setRule({ agencyId: "agency-rules-test", key: "overtime.approaching_hours", value: 32, reason: "Earlier heads-up" });
  assert.equal(store.effectiveNow("agency-rules-test").find((r) => r.key === "overtime.approaching_hours")?.value, 32);
});

test("operating rules use catalog defaults until an agency saves a value", () => {
  const defaults = operatingRulesFrom(null);
  assert.equal(defaults.medWindowBeforeMinutes, 60);
  assert.equal(defaults.noteGraceMinutes, 30);
  assert.equal(defaults.blockEarlyRecording, true);
  assert.equal(defaults.delegationsExpire, false);
  const saved = operatingRulesFrom([
    { key: "medication.window_before_minutes", value: 30, lock: "agency", source: "agency" },
    { key: "delegations.expire", value: true, lock: "agency", source: "agency" },
  ]);
  assert.equal(saved.medWindowBeforeMinutes, 30);
  assert.equal(saved.medWindowAfterMinutes, 60);
  assert.equal(saved.delegationsExpire, true);
  assert.deepEqual(saved.certificationReminderDays, [60, 30, 7]);
});

test("reminder bands, lateness, and CPI due dates follow the saved numbers", () => {
  assert.equal(reminderBand(45, [60, 30, 7]), 60);
  assert.equal(reminderBand(70, [60, 30, 7]), null);
  assert.equal(reminderBand(0, [60, 30, 7]), 7);
  assert.equal(furthestReminderDay([60, 30, 7]), 60);
  const standing = latenessStanding(8, {
    pointsPerLateItem: 1,
    warningLevels: [5, 8, 9],
    writeupThreshold: 10,
  });
  assert.equal(standing.points, 8);
  assert.equal(standing.warningAt, 8);
  assert.equal(standing.writeup, false);
  assert.equal(latenessStanding(10, { pointsPerLateItem: 1, warningLevels: [5], writeupThreshold: 10 }).writeup, true);
  assert.equal(cpiPbsDueOn("2026-10-01", 30), "2026-10-31");
});

test("event deadlines use the approved defaults and an agency's own values", () => {
  const { eventDeadlines } = operatingRulesFrom(null);
  assert.deepEqual(eventDeadlines.critical, { approveHours: 12, followUpHours: 48, closeDays: 3 });
  assert.deepEqual(eventDeadlines.high, { approveHours: 24, followUpHours: 72, closeDays: 5 });
  assert.deepEqual(eventDeadlines.moderate, { approveHours: 48, followUpHours: 120, closeDays: 10 });
  assert.deepEqual(eventDeadlines.low, { approveHours: 72, followUpHours: 168, closeDays: 14 });
  const own = operatingRulesFrom([
    { key: "events.high_approve_hours", value: 8, lock: "agency", source: "agency" },
  ]).eventDeadlines;
  assert.equal(own.high.approveHours, 8);
  assert.equal(own.high.closeDays, 5);

  const stamps = gerDeadlineStamps("High", "2026-12-03T12:00:00.000Z", own);
  assert.equal(stamps.approveDueAt, "2026-12-03T20:00:00.000Z");
  assert.equal(stamps.closeDueAt, "2026-12-08T12:00:00.000Z");
  const open = {
    ...stamps,
    status: "submitted" as const,
    resolutionStatus: "unaddressed" as const,
    resolutionDueOn: null,
    reviewedAt: null,
    resolvedAt: null,
  };
  const at = (iso: string) => new Date(iso);
  assert.deepEqual(gerDeadlines(open, at("2026-12-03T20:00:00.000Z")).map((d) => d.state), ["due", "due", "due"]);
  assert.equal(gerOverdueText(open, at("2026-12-03T20:00:01.000Z")), " · Overdue: approval");
  // A late approval alone does not mark the follow-up overdue.
  assert.equal(deriveGerResolutionDisplay(open, at("2026-12-04T12:00:00.000Z")), "unaddressed");
  assert.equal(deriveGerResolutionDisplay(open, at("2026-12-07T12:00:00.000Z")), "overdue");
  const approvedLate = { ...open, status: "approved" as const, reviewedAt: "2026-12-04T00:00:00.000Z" };
  assert.equal(gerDeadlines(approvedLate, at("2026-12-04T01:00:00.000Z"))[0].state, "late");
  // Reports from before the clocks existed have no deadlines.
  assert.deepEqual(gerDeadlines({ status: "submitted" }), []);
});

test("text, date and labelled choices validate and read clearly", () => {
  // No catalog rule is text today; the type stays for the next one.
  const address: RuleDefinition = { key: "x.address", category: "documentation", label: "Address", help: "", valueType: "text", unit: "", platformDefault: "", max: 200, siteAdjustable: false, defaultLock: "agency", sortOrder: 1 };
  const date = RULE_BY_KEY.get("cutover.vitals_date")!;
  const oversight = RULE_BY_KEY.get("monthly.rn_oversight_time")!;
  assert.equal(parseRuleInput(address, " 1 Main St "), "1 Main St");
  assert.equal(validateRuleValue(address, ""), null);
  assert.match(validateRuleValue(address, "x".repeat(201))!, /200 characters/);
  assert.equal(validateRuleValue(date, "2026-12-31"), null);
  assert.equal(validateRuleValue(date, ""), null);
  assert.match(validateRuleValue(date, "2026-02-30")!, /calendar date/);
  assert.equal(formatRuleValue(date, "2026-12-31"), "12/31/2026");
  assert.equal(formatRuleValue(date, ""), "Not set");
  assert.equal(formatRuleValue(oversight, "75_minutes"), "1.25 hours");
});
