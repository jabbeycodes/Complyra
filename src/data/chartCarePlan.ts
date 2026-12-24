/**
 * T665: THE answer to "does this Individual have a current care plan (PCSP)?"
 *
 * The chart read a plan OBLIGATION (the "read and sign the PCSP" item), while
 * Documents read the document record. On hosted, approving a PCSP activates
 * the document and never writes an obligation, so one chart said "Active" in
 * Documents and "Care plan (PCSP) missing" in readiness. The document record
 * is the source of truth: an Active PCSP document IS the care plan. Both
 * stores build PlanStackView.carePlan here, so the chart, readiness, roster,
 * dashboards and reports follow.
 */
import type { CarePlanView } from "./chart";
import type { AcknowledgmentPacket, AcknowledgmentRow, DocumentRecord, DocumentVersion } from "./types";

/** The plan obligation, for its signatures and for plans entered without a document. */
export interface CarePlanObligation {
  kind: string;
  enabled: boolean;
  title: string;
  documentVersionId: string | null;
  signedCount: number;
  assignedCount: number;
}

export interface CarePlanSources {
  documents: readonly Pick<DocumentRecord, "id" | "individualId" | "title" | "kind">[];
  versions: readonly Pick<DocumentVersion, "id" | "documentId" | "versionLabel" | "status" | "effectiveOn" | "expiresOn" | "createdAt">[];
  packets: readonly Pick<AcknowledgmentPacket, "id" | "documentVersionId">[];
  rows: readonly Pick<AcknowledgmentRow, "packetId" | "signedAt">[];
  /** This Individual's required obligations. */
  obligations: readonly CarePlanObligation[];
}

function pcspVersions(individualId: string, sources: Pick<CarePlanSources, "documents" | "versions">) {
  const documents = new Map(
    sources.documents
      .filter((row) => row.individualId === individualId && row.kind === "pcsp")
      .map((row) => [row.id, row] as const),
  );
  return sources.versions.flatMap((version) => {
    const document = documents.get(version.documentId);
    return document ? [{ version, document }] : [];
  });
}

/** The current care plan on the chart, or null when there is none. */
export function chartCarePlan(individualId: string, sources: CarePlanSources): CarePlanView | null {
  const obligations = sources.obligations.filter((row) => row.kind === "pcsp" && row.enabled);
  const current = pcspVersions(individualId, sources)
    .filter(({ version }) => version.status === "active")
    .sort((a, b) =>
      b.version.effectiveOn.localeCompare(a.version.effectiveOn) ||
      (b.version.createdAt ?? "").localeCompare(a.version.createdAt ?? ""),
    )[0];
  if (current) {
    const { version, document } = current;
    const obligation = obligations.find((row) => row.documentVersionId === version.id);
    const packetIds = new Set(
      sources.packets.filter((row) => row.documentVersionId === version.id).map((row) => row.id),
    );
    const signers = sources.rows.filter((row) => packetIds.has(row.packetId));
    return {
      title: obligation?.title ?? document.title,
      versionLabel: version.versionLabel,
      documentVersionId: version.id,
      signedCount: obligation?.signedCount ?? signers.filter((row) => row.signedAt).length,
      assignedCount: obligation?.assignedCount ?? signers.length,
      expiresOn: version.expiresOn,
    };
  }
  // No Active PCSP document. A plan item whose document record is known is
  // answered by that record (not Active), so only an item with no readable
  // document still stands for a plan.
  const known = new Set(sources.versions.map((row) => row.id));
  const entered = obligations.find((row) => !row.documentVersionId || !known.has(row.documentVersionId));
  return entered
    ? {
        title: entered.title,
        versionLabel: null,
        documentVersionId: entered.documentVersionId,
        signedCount: entered.signedCount,
        assignedCount: entered.assignedCount,
        expiresOn: null,
      }
    : null;
}

/** A PCSP is filed but not approved yet, and no current plan is in place. */
export function chartCarePlanWaiting(individualId: string, sources: Pick<CarePlanSources, "documents" | "versions">): boolean {
  const statuses = pcspVersions(individualId, sources).map(({ version }) => version.status);
  return !statuses.includes("active") && statuses.includes("pending_review");
}

/**
 * T742: the signature line beside a plan. It counts the people asked to sign,
 * not the staff who work here, and nobody is asked until a signature sheet is
 * opened, so "0/0 assigned staff signed" sat above a list of assigned staff.
 */
export function planSignatureLine({ signedCount, assignedCount }: Pick<CarePlanView, "signedCount" | "assignedCount">): string {
  if (assignedCount === 0) return "No staff have been asked to sign it yet";
  return `${signedCount} of ${assignedCount} staff asked to sign ${signedCount === 1 ? "has" : "have"} signed`;
}
