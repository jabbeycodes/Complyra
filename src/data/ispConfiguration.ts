/**
 * ISP workflow P1 — PCSP extraction → ISP Data configuration.
 *
 * Founder spec (PCSP_EXTRACTION_ISP_WORKFLOW_2026-12-07): the AI proposes,
 * the Program Manager (or anyone granted the capability) taps Add / Decline,
 * and on acceptance the system DISTRIBUTES each item to where it belongs:
 *
 *   outcome / goal          → ISP Data task set in the draft configuration
 *   protocol                → protocol tasks (steps + scheduled checks)
 *   behavior support        → behavior data item
 *   recurring diet/MD order → per-shift standing task (informational orders
 *                             stay chart orders only)
 *   provider                → profile care team (deduped, provenance)
 *   medication              → DRAFT medication order (deduped, provenance)
 *
 * The configuration REUSES the Issue #80 ISP Data model — it is an
 * isp_programs row (status draft → approved = "published") whose
 * isp_program_tasks carry a section, a group (the outcome it came from), a
 * per-task scoring scale, a frequency and an optional target. Shift notes
 * keep scoring against those tasks exactly as before.
 *
 * This module is the pure core both APIs share; the SQL RPCs in
 * 20261208100000_isp_configuration_p1.sql mirror the same rules (scale and
 * frequency inference, recurring-order detection, dedupe keys).
 */
import type { IspProgram, IspProgramTask, IspProgramView, IspScoringMethod } from "./shiftNotes";

/** T135: the live, published version of a configuration (what staff use). */
export interface IspPublishedSummary {
  id: string;
  name: string;
  approvedAt: string;
  approvedByName: string;
}

/** One upload's ISP Data configuration as the workspace shows it. */
export interface IspConfigurationView {
  /** The open draft when there is one, else the latest published version. */
  program: IspProgramView;
  scoringMethods: IspScoringMethod[];
  /** True when a draft (first configuration or revision) is open. */
  isDraft: boolean;
  /**
   * T135: the published version staff enter data against, or null when the
   * configuration was never published. While a draft revision is open this is
   * still set — the configuration stays "Published"; the revision is a
   * secondary state, never a replacement.
   */
  published: IspPublishedSummary | null;
}

/** T135: Published while any published version exists; Draft only before. */
export function configurationStatusLabel(view: Pick<IspConfigurationView, "published">): "Published" | "Draft" {
  return view.published ? "Published" : "Draft";
}

/** T135: a draft revision is open on top of a published version. */
export function revisionInProgress(view: Pick<IspConfigurationView, "isDraft" | "published">): boolean {
  return view.isDraft && view.published !== null;
}

/** T135: one tasks/meta payload for the first save that starts a revision. */
export interface ConfigRevisionInput {
  name: string;
  effectiveOn: string;
  expiresOn: string;
  tasks: ConfigTaskInput[];
}

/**
 * T134 — the chart's entry to ISP data configuration. One row per PCSP on
 * the Individual's chart that a configuration can be built from, with where
 * its configuration stands. Read through isp.configure (role default or a
 * per-person grant), never documents.review, so a grant holder sees it.
 */
export type IspConfigurationState = "none" | "draft" | "published";

export interface IspConfigurationSource {
  uploadId: string;
  fileName: string;
  uploadedAt: string;
  /**
   * T135: "published" whenever a published version exists — even while a
   * draft revision is open (see revisionInProgress); "draft" only for a
   * configuration that was never published; "none" before one is started.
   */
  state: IspConfigurationState;
  /** The draft when one is open, else the latest published configuration. */
  programId: string | null;
  programName: string | null;
  /** T135: the live published version, when there is one. */
  publishedProgramId: string | null;
  /** T135: the open draft (first configuration or revision), when there is one. */
  draftProgramId: string | null;
  /** T135: a draft revision is open on top of the published version. */
  revisionInProgress: boolean;
}

/**
 * T135: a source row from the programs on one upload. "draft" and "approved"
 * are the only statuses that count — superseded and discarded are history.
 */
export function configurationSourceState(
  programs: Pick<IspProgram, "id" | "name" | "status" | "approvedAt" | "createdAt">[],
): Pick<IspConfigurationSource, "state" | "programId" | "programName" | "publishedProgramId" | "draftProgramId" | "revisionInProgress"> {
  const draft = [...programs]
    .filter((p) => p.status === "draft")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const published = [...programs]
    .filter((p) => p.status === "approved")
    .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt))[0];
  const current = draft ?? published ?? null;
  return {
    state: published ? "published" : draft ? "draft" : "none",
    programId: current?.id ?? null,
    programName: current?.name ?? null,
    publishedProgramId: published?.id ?? null,
    draftProgramId: draft?.id ?? null,
    revisionInProgress: Boolean(draft && published),
  };
}

/**
 * T135: which of an upload's programs the workspace shows. The open draft
 * when there is one, else the latest published (then superseded) version;
 * `published` is the live version staff use, kept even while a revision is
 * open. Discarded drafts are history and never picked.
 */
export function pickConfigurationPrograms<
  T extends Pick<IspProgram, "status" | "approvedAt" | "createdAt">,
>(programs: T[]): { program: T | null; published: T | null } {
  const byApproval = (a: T, b: T) => b.approvedAt.localeCompare(a.approvedAt);
  const draft = [...programs]
    .filter((p) => p.status === "draft")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const published = [...programs].filter((p) => p.status === "approved").sort(byApproval)[0] ?? null;
  const superseded = [...programs].filter((p) => p.status === "superseded").sort(byApproval)[0] ?? null;
  return { program: draft ?? published ?? superseded, published };
}

/** T135: the published summary the workspace shows next to a revision. */
export function publishedSummary(
  program: Pick<IspProgram, "id" | "name" | "approvedAt" | "approvedByName"> | null,
): IspPublishedSummary | null {
  return program
    ? { id: program.id, name: program.name, approvedAt: program.approvedAt, approvedByName: program.approvedByName }
    : null;
}

/**
 * Upload statuses a configuration can start from: the PCSP has been read
 * (an extraction exists). Still-uploading / extracting and rejected uploads
 * cannot. Mirrors open_isp_configuration_draft() in
 * 20261209100000_isp_configuration_grant_entry.sql.
 */
export const ISP_CONFIG_SOURCE_STATUSES = ["extracted", "in_review", "approved", "activated"] as const;

export function isIspConfigSourceStatus(status: string): boolean {
  return (ISP_CONFIG_SOURCE_STATUSES as readonly string[]).includes(status);
}

/* ------------------------------------------------------------------ */
/* Grantable pipeline capabilities                                     */
/* ------------------------------------------------------------------ */

/**
 * Permissions in this pipeline are GRANTABLE, never role-locked (Joshua,
 * 2026-12-07). Each is a normal permission key whose role-template default
 * gives it to the Program Manager (and administrator); an administrator can
 * additionally grant it to ANY one staff member from Manage access. The
 * database honors the same grants inside private.has_permission().
 */
export const PIPELINE_GRANTABLE_KEYS = [
  "documents.upload",
  "documents.review",
  "isp.configure",
  // T425 / D58: not a pipeline step, but the same per-person grant path
  // (set_pipeline_permission_grant, logged; Manage access). HR holds it by
  // role default; the database reads it in private.can_reveal_cover_sheet_values().
  "hr.reveal_cover_sheet_values",
  // T454: same per-person grant path; administrator holds it by role
  // default; the database reads it in private.can_manage_staff_assignments().
  "members.manage_assignments",
  // D64: the payroll powers and pay settings — HR + administrator by role
  // default; an administrator grants any of them to one person (e.g. a
  // trusted PM). private.has_permission() honours the grant, so every
  // pay-period write and pay-settings table reads it.
  "payroll.create_period",
  "payroll.lock_period",
  "payroll.reopen_period",
  "payroll.export",
  "hub.manage_pay_settings",
  // D64 ripple: the time-clock controls — HR + administrator by role default,
  // grantable per person the same way (20261218020000).
  "timeclock.manage_kiosk_credentials",
  "timeclock.manage_remote_punch",
  // D62: same per-person grant path; administrator / PM / HM / RN hold both
  // by role default; the database reads them in private.can_save_intake_draft()
  // and private.can_activate_intake().
  "intake.save_draft",
  "intake.activate",
  // Time exception system (2026-12-18): same per-person grant path;
  // administrator / HR / PM / HM hold it by role default; the database reads
  // it in private.has_time_exception_capability() (20261218213000).
  "timeclock.manage_exceptions",
  // T455: same per-person grant path; administrator / PM hold it by role
  // default; the database reads it in private.can_transfer_individual()
  // (20261219200000).
  "individuals.transfer",
  // T456: same per-person grant path; administrator / PM hold it by role
  // default; the database reads it in private.can_discharge_individual()
  // (20261219230000).
  "individuals.discharge",
] as const;
export type PipelineGrantableKey = (typeof PIPELINE_GRANTABLE_KEYS)[number];

/** The PCSP pipeline keys proper (the Manage access "PCSP pipeline" section). */
export const PCSP_PIPELINE_KEYS = [
  "documents.upload",
  "documents.review",
  "isp.configure",
] as const satisfies readonly PipelineGrantableKey[];

/** T425 / D58: the protected-values keys (the Manage access "Protected values" section). */
export const PROTECTED_VALUE_GRANT_KEYS = [
  "hr.reveal_cover_sheet_values",
] as const satisfies readonly PipelineGrantableKey[];

/** T454: the assignment-management key (the Manage access "Houses and people" grant). */
export const STAFF_ASSIGNMENT_GRANT_KEYS = [
  "members.manage_assignments",
] as const satisfies readonly PipelineGrantableKey[];

/** D64: the payroll keys (the Manage access "Payroll" section). */
export const PAYROLL_GRANT_KEYS = [
  "payroll.create_period",
  "payroll.lock_period",
  "payroll.reopen_period",
  "payroll.export",
  "hub.manage_pay_settings",
] as const satisfies readonly PipelineGrantableKey[];

/** D64 ripple: the time-clock keys (the Manage access "Time clock" section). */
export const TIMECLOCK_GRANT_KEYS = [
  "timeclock.manage_kiosk_credentials",
  "timeclock.manage_remote_punch",
] as const satisfies readonly PipelineGrantableKey[];

/** D62: the Intake keys (the Manage access "Intake" grant). */
export const INTAKE_GRANT_KEYS = [
  "intake.save_draft",
  "intake.activate",
] as const satisfies readonly PipelineGrantableKey[];

/** Time exception system: the exception-queue key (the Manage access "Time exceptions" grant). */
export const TIME_EXCEPTION_GRANT_KEYS = [
  "timeclock.manage_exceptions",
] as const satisfies readonly PipelineGrantableKey[];

/** T455: the move-an-Individual key (the Manage access "Moving people between houses" grant). */
export const TRANSFER_GRANT_KEYS = [
  "individuals.transfer",
] as const satisfies readonly PipelineGrantableKey[];

/** T456: the discharge / re-admit key (the Manage access "Discharging people" grant). */
export const DISCHARGE_GRANT_KEYS = [
  "individuals.discharge",
] as const satisfies readonly PipelineGrantableKey[];

export const PIPELINE_GRANT_LABELS: Record<PipelineGrantableKey, { title: string; help: string }> = {
  "documents.upload": {
    title: "Upload a PCSP",
    help: "Upload a plan so the AI can propose items from it.",
  },
  "documents.review": {
    title: "Review PCSP proposals",
    help: "Tap Add or Decline on each proposed item. Added items are placed automatically.",
  },
  "isp.configure": {
    title: "Edit and publish ISP data",
    help: "Change the draft ISP data tasks, then publish them to staff.",
  },
  "hr.reveal_cover_sheet_values": {
    title: "Reveal full cover sheet values",
    help: "Show the full SSN, date of birth and driver’s license number on a completed cover sheet. Every reveal is logged; printouts stay masked.",
  },
  "members.manage_assignments": {
    title: "Manage extra houses and people",
    help: "Add a house or a person to any staff member’s assignments, or remove one. Every change is logged.",
  },
  "payroll.create_period": {
    title: "Create pay periods",
    help: "Start a new pay period, and change an open period’s dates.",
  },
  "payroll.lock_period": {
    title: "Lock pay periods",
    help: "Lock an open period so its timecards stop changing.",
  },
  "payroll.reopen_period": {
    title: "Reopen pay periods",
    help: "Reopen a locked or exported period. A reason is required and logged.",
  },
  "payroll.export": {
    title: "Export payroll",
    help: "Download the payroll file for a locked period and mark it sent to payroll.",
  },
  "hub.manage_pay_settings": {
    title: "Edit pay settings and pay rates",
    help: "Overtime rules, leave accrual, per-site pay rates and employee numbers.",
  },
  "timeclock.manage_kiosk_credentials": {
    title: "Pair house kiosks",
    help: "Generate, rotate and revoke the pairing tokens that open a home’s kiosk time clock.",
  },
  "timeclock.manage_remote_punch": {
    title: "Turn phone clock-in on or off",
    help: "Choose, home by home, whether staff may clock in and out from their phone. The kiosk is never affected.",
  },
  "intake.save_draft": {
    title: "Save intake drafts",
    help: "Save an unfinished intake, come back to it, or discard it. A draft is not on any roster or score.",
  },
  "intake.activate": {
    title: "Activate an Individual",
    help: "Turn a completed intake into a live Individual on a program site. Every activation is logged.",
  },
  "timeclock.manage_exceptions": {
    title: "Work the time exception queue",
    help: "See missed punches and other time exceptions for the houses this person already works in, and acknowledge them with a note. Every acknowledgment is logged.",
  },
  "individuals.transfer": {
    title: "Move a person to another house",
    help: "Move someone to a different house. Their chart, medicines, consents and documents go with them, and the old house loses access. Every move is logged with a reason.",
  },
  "individuals.discharge": {
    title: "Discharge and re-admit people",
    help: "Discharge someone who is leaving services. Their house place frees up, the MAR and notes stop, and their chart is kept read-only. They can be re-admitted to a house with room later. Every discharge is logged with a reason.",
  },
};

export function isPipelineGrantableKey(key: string): key is PipelineGrantableKey {
  return (PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(key);
}

/** One per-person grant (mirrors public.hr_staff_permission_grants). */
export interface StaffPermissionGrant {
  id: string;
  agencyId: string;
  staffId: string;
  permissionKey: string;
  grantedBy: string | null;
  grantedByName?: string;
  grantedAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

/** Active grants for one person, as a permission overlay. */
export function grantOverlay(
  grants: StaffPermissionGrant[],
  agencyId: string,
  staffId: string,
): Partial<Record<PipelineGrantableKey, true>> {
  const overlay: Partial<Record<PipelineGrantableKey, true>> = {};
  for (const grant of grants) {
    if (
      grant.agencyId === agencyId &&
      grant.staffId === staffId &&
      grant.revokedAt === null &&
      isPipelineGrantableKey(grant.permissionKey)
    ) {
      overlay[grant.permissionKey] = true;
    }
  }
  return overlay;
}

/* ------------------------------------------------------------------ */
/* Sections, frequency, scoring scales                                 */
/* ------------------------------------------------------------------ */

export type IspTaskSection = "outcome" | "protocol" | "behavior" | "standing_order";
export type IspTaskFrequency = "per_shift" | "daily" | "weekly";
export type IspScaleKey = "independence" | "yes_no_refused" | "numeric";

export const ISP_TASK_SECTIONS: IspTaskSection[] = ["outcome", "protocol", "behavior", "standing_order"];
export const ISP_TASK_FREQUENCIES: IspTaskFrequency[] = ["per_shift", "daily", "weekly"];
export const ISP_SCALE_KEYS: IspScaleKey[] = ["independence", "yes_no_refused", "numeric"];

export const ISP_SECTION_LABELS: Record<IspTaskSection, string> = {
  outcome: "Outcomes and goals",
  protocol: "Protocols",
  behavior: "Behavior data",
  standing_order: "Standing tasks from orders",
};

export const ISP_FREQUENCY_LABELS: Record<IspTaskFrequency, string> = {
  per_shift: "Each shift",
  daily: "Daily",
  weekly: "Weekly",
};

/**
 * The scoring scales a plan states. Names are stable: materialization finds
 * (or creates) the agency's method by scale_key, so every Individual's
 * "Independence scale" is the same method and reports line up.
 */
export const ISP_SCALES: Record<
  IspScaleKey,
  { name: string; levels: { caption: string; shortLabel: string; reportable: boolean }[] }
> = {
  independence: {
    name: "Independence scale",
    levels: [
      { caption: "Independent", shortLabel: "I", reportable: true },
      { caption: "Verbal prompt", shortLabel: "VP", reportable: true },
      { caption: "Partial assist", shortLabel: "PA", reportable: true },
      { caption: "Full assist", shortLabel: "FA", reportable: true },
    ],
  },
  yes_no_refused: {
    name: "Yes / No / Refused",
    levels: [
      { caption: "Yes", shortLabel: "Y", reportable: true },
      { caption: "No", shortLabel: "N", reportable: true },
      { caption: "Refused", shortLabel: "R", reportable: true },
    ],
  },
  numeric: {
    name: "Count toward a target",
    levels: [
      { caption: "Completed", shortLabel: "C", reportable: true },
      { caption: "Not completed", shortLabel: "NC", reportable: true },
      { caption: "Refused", shortLabel: "R", reportable: true },
    ],
  },
};

export function ispScaleLabel(key: IspScaleKey): string {
  return ISP_SCALES[key].name;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.filter((v) => typeof v === "string").join("; ").trim();
  return "";
}

/** The plan's OWN scoring method, read from how it says progress is measured. */
export function inferScale(text: string): IspScaleKey {
  const t = text.toLowerCase();
  if (/independen|verbal prompt|physical prompt|partial assist|full assist|hand[- ]over[- ]hand|level of (assist|support|prompt)|prompt level/.test(t)) {
    return "independence";
  }
  if (/\d+\s*(x|times?)\b|\bnumber of\b|\bcount\b|\bat least \d|≥|>=|\b\d+\s*(oz|ounces|ml|minutes?|steps|percent)\b|%/.test(t)) {
    return "numeric";
  }
  return "yes_no_refused";
}

/** Per shift / daily / weekly, read from the plan's frequency wording. */
export function inferFrequency(text: string): IspTaskFrequency {
  const t = text.toLowerCase();
  if (/(per|each|every|all) shifts?/.test(t)) return "per_shift";
  if (/weekly|per week|a week|each week|every week|\/\s*week|\/wk/.test(t)) return "weekly";
  if (/daily|per day|a day|each day|every day|\bqd\b|nightly|each (morning|evening|night)|every (morning|evening|night)/.test(t)) {
    return "daily";
  }
  return "per_shift";
}

/** A recurring action staff perform (fluids ≥64oz, reposition every 2h …). */
export function isRecurringOrder(text: string): boolean {
  return /(per|each|every) shift|daily|every day|each day|\bq\s?\d+\s?h\b|every \d+ hours?|times? (a|per) day|\bbid\b|\btid\b|\bqid\b|each (meal|morning|evening|night)|with (each|every) meal|at least|≥|>=|minimum of|\d+\s*(oz|ounces|ml|cups?)\b|reposition|turn(ed)? every/i.test(
    text,
  );
}

/* ------------------------------------------------------------------ */
/* Materialization plan (Stage 3)                                      */
/* ------------------------------------------------------------------ */

export interface MaterializedTask {
  section: IspTaskSection;
  groupTitle: string;
  title: string;
  instructions: string;
  scaleKey: IspScaleKey;
  frequency: IspTaskFrequency;
  measureTarget: string;
  checkSchedule: string;
  sourceItemId: string | null;
}

/** Strips the extractor's "Protocol needs delegation: " / "Diet: " prefixes. */
export function cleanItemTitle(title: string): string {
  return title
    .replace(/^(protocol needs delegation|behavior support|diet|provider|medication|diagnosis|allergy)\s*:\s*/i, "")
    .trim();
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/\n|;/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function scaleFrom(value: unknown, fallback: IspScaleKey): IspScaleKey {
  return typeof value === "string" && (ISP_SCALE_KEYS as string[]).includes(value)
    ? (value as IspScaleKey)
    : fallback;
}

function frequencyFrom(value: unknown, fallback: IspTaskFrequency): IspTaskFrequency {
  return typeof value === "string" && (ISP_TASK_FREQUENCIES as string[]).includes(value)
    ? (value as IspTaskFrequency)
    : fallback;
}

/**
 * The ISP Data tasks one accepted proposal distributes into. Empty for kinds
 * that do not feed ISP Data (providers, medications, diagnoses, …) and for
 * informational orders. Reviewer edits made in Stage 2 (detail.scoring_scale,
 * detail.frequency_key, detail.measure_target, detail.check_schedule,
 * detail.standing_task) always win over inference.
 */
export function planIspTasks(item: {
  id: string;
  itemType: string;
  title: string;
  detail: Record<string, unknown>;
}): MaterializedTask[] {
  const d = item.detail ?? {};
  const title = cleanItemTitle(item.title).slice(0, 200);
  if (item.itemType === "isp_goal") {
    const measurement = asText(d.measurement);
    const tracking = asText(d.tracking_frequency);
    const description = asText(d.description);
    const scaleKey = scaleFrom(d.scoring_scale, inferScale(`${measurement} ${description}`));
    const frequency = frequencyFrom(d.frequency_key, inferFrequency(`${tracking} ${measurement}`));
    const target =
      typeof d.measure_target === "string"
        ? d.measure_target.trim()
        : scaleKey === "numeric"
          ? [measurement, tracking].filter(Boolean).join(" — ")
          : "";
    const steps = stringList(d.support_strategies);
    const rows = steps.length > 0 ? steps : [title];
    return rows.map((step) => ({
      section: "outcome" as const,
      groupTitle: title,
      title: step.slice(0, 200),
      instructions: description.slice(0, 500),
      scaleKey,
      frequency,
      measureTarget: target.slice(0, 200),
      checkSchedule: asText(d.check_schedule).slice(0, 200),
      sourceItemId: item.id,
    }));
  }
  if (item.itemType === "protocol_needs_delegation") {
    const name = asText(d.protocol_name) || title;
    const steps = stringList(d.steps);
    const rows = steps.length > 0 ? steps : [`Follow the ${name}`];
    return rows.map((step) => ({
      section: "protocol" as const,
      groupTitle: name.slice(0, 200),
      title: step.slice(0, 200),
      instructions: asText(d.description).slice(0, 500),
      scaleKey: scaleFrom(d.scoring_scale, "yes_no_refused"),
      frequency: frequencyFrom(d.frequency_key, "per_shift"),
      measureTarget: "",
      checkSchedule: asText(d.check_schedule).slice(0, 200),
      sourceItemId: item.id,
    }));
  }
  if (item.itemType === "behavior_support") {
    const behavior = asText(d.behavior) || asText(d.description) || title;
    const strategies = stringList(d.strategies);
    return [
      {
        section: "behavior",
        groupTitle: behavior.slice(0, 200),
        title: `Did ${behavior.slice(0, 160)} occur?`,
        instructions: [
          "If yes, record what happened before, what the person did, and the support used.",
          strategies.length ? `Supports: ${strategies.join("; ")}` : "",
        ]
          .filter(Boolean)
          .join(" ")
          .slice(0, 500),
        scaleKey: scaleFrom(d.scoring_scale, "yes_no_refused"),
        frequency: frequencyFrom(d.frequency_key, "per_shift"),
        measureTarget: "",
        checkSchedule: (asText(d.record_when) || "Each occurrence").slice(0, 200),
        sourceItemId: item.id,
      },
    ];
  }
  if (item.itemType === "diet_order" || item.itemType === "physician_order") {
    const description = asText(d.description) || title;
    const frequencyText = asText(d.frequency);
    const standing =
      typeof d.standing_task === "boolean"
        ? d.standing_task
        : isRecurringOrder(`${description} ${frequencyText}`);
    if (!standing) return [];
    return [
      {
        section: "standing_order",
        groupTitle: item.itemType === "diet_order" ? "Diet order" : "Physician order",
        title: description.slice(0, 200),
        instructions: frequencyText.slice(0, 500),
        scaleKey: scaleFrom(d.scoring_scale, "yes_no_refused"),
        frequency: frequencyFrom(d.frequency_key, "per_shift"),
        measureTarget: "",
        checkSchedule: asText(d.check_schedule).slice(0, 200),
        sourceItemId: item.id,
      },
    ];
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* Stage 2b dedupe keys                                                */
/* ------------------------------------------------------------------ */

/** "Metformin ER 500 mg tablet" → "metformin er". Mirrors private.med_match_key. */
export function medicationMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b\d+(\.\d+)?\s*(mg|mcg|g|ml|units?|iu|%)\b/g, " ")
    .replace(/\b(tablets?|tabs?|capsules?|caps?|oral|solution|suspension|liquid)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Same drug when one key equals or word-prefixes the other. */
export function medicationsMatch(a: string, b: string): boolean {
  const x = medicationMatchKey(a);
  const y = medicationMatchKey(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/** "Dr. Ana Ruiz, MD" → "ana ruiz". Mirrors private.provider_match_key. */
export function providerMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/^\s*(dr\.?|doctor)\s+/, "")
    .replace(/,?\s*\b(md|do|np|pa-?c|aprn|rn|dds|dmd|phd)\b\.?/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function providersMatch(a: string, b: string): boolean {
  const x = providerMatchKey(a);
  return x.length > 0 && x === providerMatchKey(b);
}

/** The provenance line written on every materialized record. */
export function provenanceNote(acceptedByName: string, onDate: string): string {
  return `From PCSP extraction, accepted by ${acceptedByName || "a reviewer"} on ${onDate}.`;
}

/* ------------------------------------------------------------------ */
/* Distribution status (one PM-facing flow)                            */
/* ------------------------------------------------------------------ */

export type DistributionState =
  | "placed"
  | "already_on_chart"
  /** Added before T697: not on the chart yet, a reviewer puts it there. */
  | "confirmed_only"
  /** Kept on the review; nothing on the chart or in Training was made from it. */
  | "recorded_only"
  | "pending_phase"
  | "declined"
  | "removed_after_placing";

export interface DistributionStatus {
  state: DistributionState;
  /** Where the item went, in plain words. */
  label: string;
}

/**
 * Where an accepted item went, read from what the server wrote on the item
 * (detail.*). Training needs and equipment show "pending" for their phase —
 * they are never a manual step.
 */
export function distributionStatus(item: {
  itemType: string;
  status: string;
  detail: Record<string, unknown>;
}): DistributionStatus | null {
  const d = item.detail ?? {};
  if (d.placement_removed_at) {
    return { state: "removed_after_placing", label: "Placed, then removed by a reviewer." };
  }
  if (item.status === "removed") return { state: "declined", label: "Declined — nothing was placed." };
  if (item.status !== "activated") return null;
  if (d.already_on_chart) {
    return {
      state: "already_on_chart",
      label:
        d.existing_status === "resolved"
          ? "On the chart as resolved. Ask the nurse whether it is active again."
          : item.itemType !== "provider"
          ? "Already on chart — not duplicated."
          : "Already on the care team — not duplicated.",
    };
  }
  switch (item.itemType) {
    case "provider":
      return { state: "placed", label: "Added to the profile care team." };
    case "medication":
      return {
        state: "placed",
        label: "Draft medication order created. A nurse or PM completes and activates it.",
      };
    case "isp_goal":
    case "behavior_support":
      return { state: "placed", label: "Added to the draft ISP data." };
    case "protocol_needs_delegation":
      return {
        state: "placed",
        label: "Added to the draft ISP data. Delegation training draft is with the nurse.",
      };
    case "physician_order":
    case "diet_order":
      return d.isp_task_count
        ? { state: "placed", label: "Added to physician orders and as a standing task in the draft ISP data." }
        : { state: "placed", label: "Added to the physician orders." };
    case "training_requirement":
      return { state: "pending_phase", label: "Not assigned to staff yet. Assign it in Training." };
    case "diagnosis":
      return d.chart_entry
        ? { state: "placed", label: "Added to the chart's diagnoses." }
        : { state: "confirmed_only", label: "Not on the chart yet." };
    case "allergy":
      return d.chart_entry
        ? { state: "placed", label: "Added to the chart's allergies." }
        : { state: "confirmed_only", label: "Not on the chart yet." };
    case "deadline":
      return { state: "recorded_only", label: "Kept with this review. It does not send a reminder." };
    default:
      return { state: "recorded_only", label: "Kept with this review." };
  }
}

/* ------------------------------------------------------------------ */
/* Publish & acknowledge (Stage 6, P1 portion)                         */
/* ------------------------------------------------------------------ */

export interface IspAcknowledgement {
  id: string;
  agencyId: string;
  programId: string;
  staffUserId: string;
  staffName: string;
  acknowledgedAt: string;
  /** The publish this acknowledgement answers (program.approvedAt at the time). */
  publishedAt: string;
}

/** True when the staff member acknowledged THIS publish of the program. */
export function hasCurrentAcknowledgement(
  program: Pick<IspProgram, "id" | "approvedAt">,
  acks: IspAcknowledgement[],
  staffUserId: string,
): boolean {
  return acks.some(
    (ack) =>
      ack.programId === program.id &&
      ack.staffUserId === staffUserId &&
      ack.publishedAt === program.approvedAt,
  );
}

/**
 * Data entry is open for this person on this program. Drafts never are;
 * a published configuration needs this person's acknowledgement first.
 */
export function ispEntryUnlocked(
  program: Pick<IspProgram, "id" | "status" | "approvedAt" | "requiresAcknowledgement">,
  acks: IspAcknowledgement[],
  staffUserId: string,
): boolean {
  if (program.status !== "approved") return false;
  if (!program.requiresAcknowledgement) return true;
  return hasCurrentAcknowledgement(program, acks, staffUserId);
}

export interface ReadinessStaff {
  userId: string;
  name: string;
  roleKey: string;
}

export interface ReadinessRow extends ReadinessStaff {
  state: "acknowledged" | "pending";
  acknowledgedAt: string | null;
  /** Plain-words reasons data entry is still blocked for this person. */
  blocking: string[];
}

export interface IspReadiness {
  programId: string;
  status: IspProgram["status"];
  published: boolean;
  rows: ReadinessRow[];
  acknowledgedCount: number;
  pendingCount: number;
  /** Plan-level blockers ("Not published yet", P3 pending items). */
  blocking: string[];
}

/** Roles that write shift notes and so must acknowledge a published plan. */
export const ACKNOWLEDGING_ROLE_KEYS = ["dsp", "house_manager", "nurse"] as const;

export function computeReadiness(
  program: Pick<IspProgram, "id" | "status" | "approvedAt" | "requiresAcknowledgement">,
  staff: ReadinessStaff[],
  acks: IspAcknowledgement[],
): IspReadiness {
  const published = program.status === "approved";
  const rows: ReadinessRow[] = staff
    .map((person) => {
      const ack = acks.find(
        (a) =>
          a.programId === program.id &&
          a.staffUserId === person.userId &&
          a.publishedAt === program.approvedAt,
      );
      const blocking: string[] = [];
      if (!published) blocking.push("Plan is not published yet.");
      else if (!ack) blocking.push("Has not acknowledged the plan and tasks.");
      return {
        ...person,
        state: ack && published ? ("acknowledged" as const) : ("pending" as const),
        acknowledgedAt: ack && published ? ack.acknowledgedAt : null,
        blocking,
      };
    })
    .sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === "pending" ? -1 : 1));
  const acknowledgedCount = rows.filter((r) => r.state === "acknowledged").length;
  return {
    programId: program.id,
    status: program.status,
    published,
    rows,
    acknowledgedCount,
    pendingCount: rows.length - acknowledgedCount,
    blocking: published ? [] : ["Publish the configuration before staff can acknowledge it."],
  };
}

/* ------------------------------------------------------------------ */
/* Workspace helpers                                                   */
/* ------------------------------------------------------------------ */

export interface ConfigTaskInput {
  id?: string;
  section: IspTaskSection;
  groupTitle: string;
  title: string;
  instructions: string;
  scaleKey: IspScaleKey;
  frequency: IspTaskFrequency;
  measureTarget: string;
  checkSchedule: string;
  sourceItemId?: string | null;
}

/** Upper bound on tasks in one configuration (outcomes × steps + protocols …). */
export const MAX_CONFIG_TASKS = 150;

/** Validate + normalize the workspace's task list before it is saved. */
export function normalizeConfigTasks(tasks: ConfigTaskInput[]): ConfigTaskInput[] {
  const clean = tasks
    .map((task) => ({
      ...task,
      section: (ISP_TASK_SECTIONS as string[]).includes(task.section) ? task.section : "outcome",
      groupTitle: task.groupTitle.trim().slice(0, 200),
      title: task.title.trim().slice(0, 200),
      instructions: task.instructions.trim().slice(0, 500),
      scaleKey: scaleFrom(task.scaleKey, "yes_no_refused"),
      frequency: frequencyFrom(task.frequency, "per_shift"),
      measureTarget: task.measureTarget.trim().slice(0, 200),
      checkSchedule: task.checkSchedule.trim().slice(0, 200),
      sourceItemId: task.sourceItemId ?? null,
    }))
    .filter((task) => task.title.length > 0);
  if (clean.length > MAX_CONFIG_TASKS) {
    throw new Error(`An ISP data configuration holds at most ${MAX_CONFIG_TASKS} tasks.`);
  }
  return clean;
}

/** Tasks grouped by section, then by group title, in saved order. */
export function groupConfigTasks<T extends Pick<IspProgramTask, "sortOrder"> & { section?: IspTaskSection; groupTitle?: string }>(
  tasks: T[],
): { section: IspTaskSection; groups: { title: string; tasks: T[] }[] }[] {
  const sorted = [...tasks].sort((a, b) => a.sortOrder - b.sortOrder);
  return ISP_TASK_SECTIONS.map((section) => {
    const inSection = sorted.filter((t) => (t.section ?? "outcome") === section);
    const groups: { title: string; tasks: T[] }[] = [];
    for (const task of inSection) {
      const title = task.groupTitle ?? "";
      let group = groups.find((g) => g.title === title);
      if (!group) {
        group = { title, tasks: [] };
        groups.push(group);
      }
      group.tasks.push(task);
    }
    return { section, groups };
  }).filter((s) => s.groups.length > 0);
}

function methodForTask(
  task: Pick<IspProgramTask, "scoringMethodId">,
  program: Pick<IspProgram, "scoringMethodId">,
  methods: IspScoringMethod[],
): IspScoringMethod | null {
  return (
    methods.find((m) => m.id === task.scoringMethodId) ??
    methods.find((m) => m.id === program.scoringMethodId) ??
    null
  );
}

/** The levels staff score a task with: its own scale, else the program's. */
export function levelsForTask(...args: Parameters<typeof methodForTask>) {
  return [...(methodForTask(...args)?.levels ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * T792: the scales a plan's tasks are scored on, in task order. A PCSP plan
 * sets a scale on each task; the plan's own method is only the default, so
 * naming that one hides choices such as Partial assist. A plan with no tasks
 * yet answers with its default.
 */
export function planScales(
  program: Pick<IspProgramView, "scoringMethodId" | "scoringMethod" | "tasks">,
  methods: IspScoringMethod[],
): { method: IspScoringMethod; choices: string; taskCount: number }[] {
  const all = program.scoringMethod ? [program.scoringMethod, ...methods] : methods;
  const counts = new Map<IspScoringMethod, number>();
  for (const task of [...program.tasks].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const method = methodForTask(task, program, all);
    if (method) counts.set(method, (counts.get(method) ?? 0) + 1);
  }
  if (program.tasks.length === 0 && program.scoringMethod) counts.set(program.scoringMethod, 0);
  return [...counts].map(([method, taskCount]) => ({
    method,
    taskCount,
    choices: levelsForTask({ scoringMethodId: method.id }, program, all).map((level) => level.caption).join(" / "),
  }));
}

/** The names of those scales, for one line of text. */
export function planScaleNames(...args: Parameters<typeof planScales>): string {
  return planScales(...args).map((scale) => scale.method.name).join(", ");
}

/** What a saved score says. The level can come from any task's scale, not only the plan's default. */
export function scoreCaption(
  levelId: string,
  program: Pick<IspProgramView, "scoringMethod"> | null | undefined,
  methods: IspScoringMethod[],
): string {
  return [...(program?.scoringMethod?.levels ?? []), ...methods.flatMap((method) => method.levels)]
    .find((level) => level.id === levelId)?.caption ?? "Scored";
}

/** goalService line for a configuration: the outcomes it carries. */
export function configurationGoalSummary(tasks: { section?: IspTaskSection; groupTitle?: string }[]): string {
  const outcomes = [
    ...new Set(
      tasks.filter((t) => (t.section ?? "outcome") === "outcome").map((t) => (t.groupTitle ?? "").trim()).filter(Boolean),
    ),
  ];
  // A configuration with no outcomes (protocols / behavior / standing tasks
  // only) still carries a goal line, so progress notes can be saved.
  return outcomes.length
    ? `PCSP outcomes: ${outcomes.join("; ")}`.slice(0, 4000)
    : "ISP data from the current PCSP";
}
