/**
 * staffReadiness.ts — THE readiness engine (HR P0: H-17 / H-18 / H-19,
 * 2026-12-05).
 *
 * Before this module, "is this staff member ready to work?" had no
 * answer — seven surfaces each counted something different (requirement
 * register rows, the readiness roll-up, binder % complete, certificate
 * badges) and none of them said READY or NOT READY. This engine computes
 * ONE verdict per staff member from the EXISTING records, reusing the two
 * derivations that already own them:
 *
 *  - the agency's readiness requirements (hr_readiness_requirements),
 *    rolled up by `rollupCompliance` (data/hr.ts), and
 *  - the staff member's New Hire Binder (hr_binders snapshot + wallet
 *    documents + emergency contact + linked certificates, training and
 *    acknowledgments), derived by `deriveBinder` (data/newHireBinder.ts).
 *
 * No new store, no new table: every input is read through the same
 * HrStore / API calls the Binder Board and the Hub already use. Builds
 * that add binder items or requirement records (candidate intake &
 * onboarding) compose automatically — whatever lands in those records is
 * what the verdict reads.
 *
 * Verdict rule (pure, `computeStaffReadiness`):
 *  - NOT READY when any applicable readiness requirement is missing or
 *    expired, or any REQUIRED binder item is not satisfied (missing,
 *    expired, returned, training in progress, or a wallet document still
 *    awaiting HR verification). Each one is a named reason.
 *  - Due-soon items are still READY (they are current today).
 *  - Optional binder items and informational "records" items never count.
 *  - Nothing assessed (no applicable requirement and no binder) is NOT
 *    READY with an explicit "not assessed" reason — no rows is never a
 *    pass.
 *
 * Evidence assembly (`assembleReadinessEvidence`) is shared with the
 * Binder Board and the binder tab so the verdict and the binder can never
 * read different records:
 *  - certificates come from the certificate records HR enters (the
 *    certificates API — the same call the HR certificate views make)
 *    merged with the HR store's projection (H-19: the self-view used to
 *    read an empty projection while HR saw the record);
 *  - HR-verified wallet documents are handed to the requirement roll-up
 *    so "document" requirements are satisfied by HR's verification
 *    (H-18).
 */
import {
  rollupCompliance,
  type ComplianceEvidence,
  type HrDocument,
  type HrDocumentAck,
  type HrReadinessRequirement,
  type ReadinessResult,
} from "./hr";
import type { HrStore } from "./hrStore";
import {
  BACKGROUND_AUTHORIZATION_ITEM_KEY,
  binderKeyMatches,
  deriveBinder,
  type BinderEvidence,
  type DerivedBinder,
  type DerivedBinderItem,
  type StaffBinder,
} from "./newHireBinder";
import { summarizePerformanceRecords } from "./performanceRecords";
import { documentHasReadableContent } from "./starterDocuments";
import { hasPermission } from "./permissions";
import type { SessionUser, StaffCertificate, StaffTrainingProfile } from "./types";

/* ------------------------------------------------------------------ */
/* Verdict model                                                       */
/* ------------------------------------------------------------------ */

export type ReadinessVerdict = "ready" | "not_ready";

/** The one wording every surface uses — text, never color alone. */
export const READINESS_VERDICT_LABELS: Record<ReadinessVerdict, string> = {
  ready: "READY",
  not_ready: "NOT READY",
};

export interface ReadinessReason {
  /** Stable id: "requirement:<id>", "binder:<itemKey>", "unassessed", or "binder-unavailable". */
  id: string;
  source: "requirement" | "binder" | "assessment";
  /** The unmet requirement, by name. */
  label: string;
  /** Why it is unmet ("No evidence on file", "expired May 1, 2026", …). */
  detail: string;
}

export interface StaffReadiness {
  staffId: string;
  verdict: ReadinessVerdict;
  /** Every unmet requirement, most urgent source first. Empty when READY. */
  reasons: ReadinessReason[];
  /** The requirement roll-up the verdict read (per-requirement detail). */
  requirements: ReadinessResult[];
  /** The derived binder the verdict read (null when none could load). */
  binder: DerivedBinder | null;
  /**
   * THE assigned-requirements population (T172/T185/T189/T193): every
   * item the verdict judges — each applicable readiness requirement plus
   * each required New Hire Binder item that is not the same record as a
   * requirement — with its status. Every personal-compliance surface (the
   * donut, the My Compliance list, the "No requirements assigned" empty
   * state, the Overview card/strip, the mobile card/band/panel) counts
   * THIS list, so a donut can never say 1 while the list beside it names
   * 33. The verdict's requirement/binder reasons are exactly the
   * missing-or-expired items of this list.
   */
  items: ReadinessItem[];
}

/**
 * One item of the assigned-requirements population. Shaped like a
 * requirement roll-up row (ReadinessResult) so the existing summaries,
 * donut segments and lists read it unchanged; `source` says which record
 * family it came from. Binder items carry a requirement-shaped subject
 * whose id is "binder:<itemKey>" (the same id as the verdict reason).
 */
export interface ReadinessItem extends ReadinessResult {
  source: "requirement" | "binder";
}

/** Binder statuses that leave a required item unmet. */
const UNMET_BINDER_STATUSES = new Set([
  "missing",
  "expired",
  "returned",
  "in_progress",
  "on_file",
]);

/**
 * Whether a binder row and a readiness requirement are the same record:
 * the verdict's own rule (the linked item's matchKeys name the
 * requirement key). The population and the verdict share it, so the
 * donut and the reasons can never fold records differently.
 */
function isSameRecord(row: DerivedBinderItem, requirement: ReadinessResult["requirement"]): boolean {
  return (
    requirement.kind === row.item.kind && binderKeyMatches(row.item.matchKeys, requirement.key)
  );
}

function binderSubjectKind(kind: DerivedBinderItem["item"]["kind"]): HrReadinessRequirement["kind"] {
  return kind === "certificate" || kind === "training" || kind === "acknowledgment"
    ? kind
    : "document";
}

function binderItemStatus(row: DerivedBinderItem): ReadinessResult["status"] | null {
  if (row.satisfied) return row.status === "due_soon" ? "due_soon" : "complete";
  return UNMET_BINDER_STATUSES.has(row.status) ? "missing_or_expired" : null;
}

/**
 * Build the population (pure). Requirements come first, in roll-up
 * order; binder items follow in binder order. A binder item that names
 * the same record as a requirement is one record, counted once:
 *  - an UNMET binder item is folded into a matching UNMET requirement
 *    (the requirement's row already names the gap — the verdict's rule);
 *  - a met binder item is folded into any matching requirement.
 * An unmet binder item beside a met requirement stays its own item —
 * the verdict names it as its own reason, so the population counts it.
 * Optional items and informational "records" items are never counted.
 */
export function readinessPopulation(
  requirements: ReadinessResult[],
  binder: DerivedBinder | null,
): ReadinessItem[] {
  const items: ReadinessItem[] = requirements.map((result) => ({
    ...result,
    source: "requirement" as const,
  }));
  const rows = binder ? binder.sections.flatMap((section) => section.items) : [];
  for (const row of rows) {
    if (!row.required || row.item.kind === "records") continue;
    const status = binderItemStatus(row);
    if (status === null) continue;
    const matching = requirements.filter((r) => isSameRecord(row, r.requirement));
    const folded =
      status === "missing_or_expired"
        ? matching.some((r) => r.status === "missing_or_expired")
        : matching.length > 0;
    if (folded) continue;
    items.push({
      source: "binder",
      requirement: {
        id: `binder:${row.item.key}`,
        agencyId: "",
        key: row.item.key,
        label: row.item.label,
        kind: binderSubjectKind(row.item.kind),
        dueEveryDays: null,
        requiredRoleKeys: [],
        active: true,
      },
      status,
      evidenceNote:
        status === "missing_or_expired" ? binderReasonDetail(row) : row.note || null,
      dueOn: row.certificate?.expiresOn ?? null,
    });
  }
  return items;
}

export const NOT_ASSESSED_REASON: ReadinessReason = {
  id: "unassessed",
  source: "assessment",
  label: "Readiness not assessed",
  detail:
    "No readiness requirement or New Hire Binder item applies to this staff member yet, so there is nothing to clear them against.",
};

export const BINDER_UNAVAILABLE_REASON: ReadinessReason = {
  id: "binder-unavailable",
  source: "assessment",
  label: "New Hire Binder could not be checked",
  detail: "This staff member's binder records could not be loaded, so readiness cannot be confirmed.",
};

/** "CPR certification — No evidence on file" */
export function readinessReasonText(reason: ReadinessReason): string {
  return reason.detail ? `${reason.label} — ${reason.detail}` : reason.label;
}

/** "NOT READY: CPR certification — …; Resume — …" (one-line summary). */
export function readinessSummaryText(readiness: StaffReadiness): string {
  const label = READINESS_VERDICT_LABELS[readiness.verdict];
  if (readiness.verdict === "ready") return label;
  return `${label}: ${readiness.reasons.map(readinessReasonText).join("; ")}`;
}

function binderReasonDetail(row: DerivedBinderItem): string {
  if (row.status === "on_file") {
    // Uploaded, not yet verified: the record is not HR-confirmed, so the
    // requirement is not met — this is exactly what HR verification flips.
    return "Uploaded — awaiting HR verification";
  }
  return row.note;
}

/**
 * The ONE verdict. Pure: the requirement roll-up and the derived binder
 * in, a verdict with named reasons out.
 */
export function computeStaffReadiness(input: {
  staffId: string;
  requirements: ReadinessResult[];
  binder: DerivedBinder | null;
  /** True when the binder exists in principle but could not be read. */
  binderUnavailable?: boolean;
}): StaffReadiness {
  const { staffId, requirements, binder } = input;
  const reasons: ReadinessReason[] = [];
  const unmetRequirements = requirements.filter(
    (r) => r.status === "missing_or_expired",
  );
  for (const result of unmetRequirements) {
    reasons.push({
      id: `requirement:${result.requirement.id}`,
      source: "requirement",
      label: result.requirement.label,
      detail: result.evidenceNote ?? "No evidence on file",
    });
  }
  const binderRows = binder
    ? binder.sections.flatMap((section) => section.items)
    : [];
  for (const row of binderRows) {
    if (!row.required || row.satisfied || row.item.kind === "records") continue;
    if (!UNMET_BINDER_STATUSES.has(row.status)) continue;
    // One record, one reason: a binder certificate item and an unmet
    // certificate requirement naming the same certificate are the same
    // gap — the requirement's reason already names it.
    const duplicate = unmetRequirements.some((r) => isSameRecord(row, r.requirement));
    if (duplicate) continue;
    reasons.push({
      id: `binder:${row.item.key}`,
      source: "binder",
      label: row.item.label,
      detail: binderReasonDetail(row),
    });
  }
  if (input.binderUnavailable) {
    // An unreadable binder is never a pass.
    reasons.push(BINDER_UNAVAILABLE_REASON);
  } else {
    const assessed =
      requirements.length > 0 || (binder !== null && binder.totalItems > 0);
    if (!assessed) reasons.push(NOT_ASSESSED_REASON);
  }
  return {
    staffId,
    verdict: reasons.length === 0 ? "ready" : "not_ready",
    reasons,
    requirements,
    binder,
    items: readinessPopulation(requirements, binder),
  };
}

/**
 * The population a surface counts, for readiness objects built before
 * `items` existed (test doubles, cached shapes): falls back to building
 * it from the same requirements + binder the verdict read.
 */
export function readinessItems(readiness: StaffReadiness | null | undefined): ReadinessItem[] {
  if (!readiness) return [];
  return readiness.items ?? readinessPopulation(readiness.requirements, readiness.binder);
}

/* ------------------------------------------------------------------ */
/* Who may see a verdict                                               */
/* ------------------------------------------------------------------ */

/** Roles that read every staff member's binder (binder_subject_visible). */
const AGENCY_WIDE_BINDER_READERS = new Set([
  "administrator",
  "compliance_admin",
  "hr",
  "auditor",
]);

/**
 * Whether this viewer can read the records a verdict is computed from —
 * the client mirror of the binder_subject_visible RLS rule (self, team
 * viewers within their scope, agency-wide HR/admin/auditor). A viewer
 * outside it would read an EMPTY binder and get a false NOT READY, so
 * surfaces show "not in your access" instead of a verdict for them.
 */
export function canReadStaffReadiness(
  viewer: Pick<SessionUser, "userId" | "roleKey" | "role" | "permissions">,
  staffId: string,
): boolean {
  if (staffId === viewer.userId) return true;
  if (AGENCY_WIDE_BINDER_READERS.has(viewer.roleKey)) return true;
  return hasPermission(viewer, "hub.view_team");
}

/* ------------------------------------------------------------------ */
/* Evidence assembly (shared with the Binder Board + binder tab)       */
/* ------------------------------------------------------------------ */

/** The API calls readiness reads (structural — LocalApi and HostedApi). */
export interface ReadinessApi {
  getStaffTrainingProfile?(userId: string): Promise<StaffTrainingProfile>;
  listCertificates?(userId: string): Promise<StaffCertificate[]>;
}

export type ReadinessStore = Pick<
  HrStore,
  | "listReadinessRequirements"
  | "getComplianceEvidence"
  | "listBinderDocuments"
  | "getEmergencyContact"
  | "listDocuments"
  | "listDocumentAcks"
> &
  Partial<
    Pick<
      HrStore,
      | "peekBinder"
      | "getBinder"
      | "listPerformanceReviews"
      | "listStaffCorrectiveActions"
      | "getBackgroundAuthorization"
    >
  >;

const EMPTY_EVIDENCE = (): ComplianceEvidence => ({
  certs: [],
  trainings: [],
  delegations: [],
  docAcks: [],
});

/**
 * Fold the certificate records HR enters (certificates API) into the HR
 * store's compliance projection. Same name + same renewal date is the
 * same record; anything else is added. H-19: the projection alone was
 * empty for a staff member reading their own file, so the self-view said
 * "missing" for a certificate HR saw as valid.
 */
export function mergeCertificateEvidence(
  evidence: ComplianceEvidence,
  certificates: Pick<StaffCertificate, "certName" | "expiresOn" | "requirementId">[],
): ComplianceEvidence {
  // The approved requirement is part of the identity: two records alike in
  // name and date can count for different requirements.
  const idOf = (name: string, expiresOn: string, requirementId?: string | null) =>
    `${name.trim().toLowerCase()}|${expiresOn.slice(0, 10)}|${requirementId ?? ""}`;
  const seen = new Set(evidence.certs.map((c) => idOf(c.name, c.expiresOn, c.requirementId)));
  const certs = evidence.certs.slice();
  for (const cert of certificates) {
    const id = idOf(cert.certName, cert.expiresOn, cert.requirementId);
    if (seen.has(id)) continue;
    seen.add(id);
    certs.push({
      key: cert.certName, name: cert.certName, expiresOn: cert.expiresOn,
      ...(cert.requirementId ? { requirementId: cert.requirementId } : {}),
    });
  }
  return { ...evidence, certs };
}

/** Reads shared by every staff member in one load (one call each). */
export interface ReadinessSharedReads {
  requirements: Promise<HrReadinessRequirement[]>;
  documents: Promise<HrDocument[]>;
  acks: Promise<HrDocumentAck[]>;
}

export function readinessSharedReads(store: ReadinessStore): ReadinessSharedReads {
  // Lazy + memoized: the binder views share this bundle but never need the
  // requirement list, so it is only read when a verdict asks for it.
  let requirements: Promise<HrReadinessRequirement[]> | null = null;
  let documents: Promise<HrDocument[]> | null = null;
  let acks: Promise<HrDocumentAck[]> | null = null;
  return {
    get requirements() {
      if (!requirements) {
        const read = store.listReadinessRequirements();
        requirements = read;
        // T819: a failed read is not kept, so opening the page again asks again.
        read.catch(() => {
          if (requirements === read) requirements = null;
        });
      }
      return requirements;
    },
    get documents() {
      return (documents ??= store.listDocuments().catch(() => []));
    },
    get acks() {
      return (acks ??= store.listDocumentAcks().catch(() => []));
    },
  };
}

export interface AssembledReadinessEvidence {
  binder: StaffBinder | null;
  compliance: ComplianceEvidence;
  binderEvidence: BinderEvidence;
}

/**
 * The binder a readiness read derives against: the staff member's issued
 * binder, or — when none is issued yet — the unsaved snapshot their role
 * would receive (`peekBinder`, no write). Stores without peekBinder (test
 * doubles) fall back to getBinder.
 */
async function readinessBinder(
  store: ReadinessStore,
  staffId: string,
  roleKey: string,
): Promise<StaffBinder | null> {
  try {
    if (store.peekBinder) return await store.peekBinder(staffId, roleKey);
    if (store.getBinder) return await store.getBinder(staffId, roleKey);
  } catch {
    // A binder that cannot be read is reported, not guessed.
  }
  return null;
}

/**
 * Assemble every record the verdict reads for one staff member. The
 * Binder Board and the binder tab use this same assembly, so a binder
 * row and the verdict can never disagree about a record.
 */
export async function assembleReadinessEvidence(
  store: ReadinessStore,
  api: ReadinessApi | null | undefined,
  staffId: string,
  roleKey: string,
  shared: ReadinessSharedReads,
  options: { binder?: StaffBinder | null; withPerformance?: boolean } = {},
): Promise<AssembledReadinessEvidence> {
  const [binder, wallet, contact, projection, certificates, profile, docs, acks, perf, coverSheet] =
    await Promise.all([
      options.binder !== undefined
        ? Promise.resolve(options.binder)
        : readinessBinder(store, staffId, roleKey),
      store.listBinderDocuments(staffId).catch(() => []),
      store.getEmergencyContact(staffId).catch(() => null),
      store.getComplianceEvidence(staffId).catch(EMPTY_EVIDENCE),
      api?.listCertificates
        ? api.listCertificates(staffId).catch((): StaffCertificate[] => [])
        : Promise.resolve([] as StaffCertificate[]),
      api?.getStaffTrainingProfile
        ? api.getStaffTrainingProfile(staffId).catch(() => null)
        : Promise.resolve(null),
      shared.documents,
      shared.acks,
      options.withPerformance && store.listPerformanceReviews && store.listStaffCorrectiveActions
        ? Promise.all([
            store.listPerformanceReviews(staffId).catch(() => []),
            store.listStaffCorrectiveActions(staffId).catch(() => []),
          ])
        : Promise.resolve(null),
      // T263: the cover sheet the background-authorization item resolves to.
      store.getBackgroundAuthorization
        ? store.getBackgroundAuthorization(staffId).catch(() => null)
        : Promise.resolve(null),
    ]);
  const itemLabels = new Map(
    (binder?.sections ?? []).flatMap((s) => s.items.map((i) => [i.key, i.label] as const)),
  );
  const verifiedWallet = wallet
    .filter((d) => d.status === "verified")
    .map((d) => ({
      itemKey: d.itemKey,
      label: itemLabels.get(d.itemKey) ?? d.itemKey,
      verifiedAt: d.verifiedAt ?? d.updatedAt,
    }));
  // A completed cover sheet is the verified background authorization, so the
  // readiness roll-up reads the same record the binder item resolves to.
  const sheetEntry =
    coverSheet?.state === "complete" &&
    !verifiedWallet.some((d) => d.itemKey === BACKGROUND_AUTHORIZATION_ITEM_KEY)
      ? [{
          itemKey: BACKGROUND_AUTHORIZATION_ITEM_KEY,
          label: itemLabels.get(BACKGROUND_AUTHORIZATION_ITEM_KEY) ?? "Background authorization",
          verifiedAt: coverSheet.completedAt ?? coverSheet.signedOn ?? "",
        }]
      : [];
  const compliance: ComplianceEvidence = {
    ...mergeCertificateEvidence(projection, certificates),
    binderDocuments: [...verifiedWallet, ...sheetEntry],
  };
  const titleById = new Map(docs.map((d) => [d.id, d.title]));
  const binderEvidence: BinderEvidence = {
    certificates: compliance.certs.map((c) => ({ certName: c.name, expiresOn: c.expiresOn })),
    trainingProfile: profile,
    documentAcks: acks
      .filter((a) => a.staffId === staffId)
      .map((a) => ({ docKey: titleById.get(a.docId) ?? a.docId, ackedAt: a.ackedAt })),
    libraryDocuments: docs.map((d) => ({
      title: d.title,
      hasContent: documentHasReadableContent(d),
      active: d.active,
    })),
    walletDocuments: wallet,
    emergencyContact: contact,
    backgroundAuthorization: coverSheet,
    ...(perf ? { performance: summarizePerformanceRecords(perf[0], perf[1]) } : {}),
  };
  return { binder, compliance, binderEvidence };
}

/* ------------------------------------------------------------------ */
/* Loader                                                              */
/* ------------------------------------------------------------------ */

export interface ReadinessSubject {
  userId: string;
  roleKey: string;
}

/**
 * Load the verdict for one staff member. `today` is the Central-day stamp
 * the binder derivation uses; `nowIso` drives the requirement roll-up —
 * the same clocks the Binder Board and the Hub already pass.
 */
export async function loadStaffReadiness(
  store: ReadinessStore,
  api: ReadinessApi | null | undefined,
  subject: ReadinessSubject,
  shared: ReadinessSharedReads,
  clock: { nowIso: string; today: string },
): Promise<StaffReadiness> {
  const requirements = await shared.requirements;
  const assembled = await assembleReadinessEvidence(
    store,
    api,
    subject.userId,
    subject.roleKey,
    shared,
  );
  const rollup = rollupCompliance(
    subject.userId,
    subject.roleKey,
    requirements,
    assembled.compliance,
    clock.nowIso,
  );
  const derived = assembled.binder
    ? deriveBinder(assembled.binder, assembled.binderEvidence, clock.today)
    : null;
  return computeStaffReadiness({
    staffId: subject.userId,
    requirements: rollup,
    binder: derived,
    binderUnavailable:
      assembled.binder === null && Boolean(store.peekBinder || store.getBinder),
  });
}
