/**
 * IntakeStatus — one line on the chart Overview that says where this
 * Individual's intake stands (Intake Phase 2):
 *
 *   PCSP ready for review · 3 approved items not turned on yet ·
 *   Physician: Dr. Maya Chen · 4 physician orders on file
 *
 * It reads filed PCSP approvals, AI document uploads and their extraction,
 * the standing order list and provider contacts, and links to the Extraction
 * review page; it stores nothing of its own. Shown to roles that can
 * upload or review documents.
 */
import { useEffect, useMemo, useState } from "react";
import { useData } from "../../data/DataProvider";
import {
  canReviewDocuments,
  canUploadDocuments,
  getDocumentsApi,
  type DocumentUploadSummary,
} from "./documents";
import { pickPhysicianContact } from "../../data/physicianOrderLetter";
import { formatAgencyDateTime } from "../../data/agencyTime";
import type { PcspAcknowledgmentApproval } from "../../data/types";
import type { ProviderContact } from "../../data/planStack";

export interface IntakeFacts {
  uploads: DocumentUploadSummary[];
  pcspApproval?: PcspAcknowledgmentApproval | null;
  /** Approved-but-not-activated items on the latest approved PCSP. */
  itemsWaiting: number;
  activeOrders: number;
  physicianName: string | null;
}

export interface IntakeChip {
  key: string;
  text: string;
  tone: "action" | "ok" | "missing";
  uploadId?: string;
}

/** Pure: the chips the strip shows, in reading order. */
export function intakeChips(facts: IntakeFacts): IntakeChip[] {
  const chips: IntakeChip[] = [];
  const pcsps = facts.uploads
    .filter((u) => u.documentType === "pcsp")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const { pcspApproval } = facts;
  if (pcspApproval) {
    chips.push({
      key: "pcsp-acknowledgment",
      text: `PCSP reviewed · Approved by ${pcspApproval.approvedBy ?? "former staff member"} · ${formatAgencyDateTime(pcspApproval.approvedAt, { year: true })}`,
      tone: "ok",
    });
  }
  const waiting = pcsps.find((u) => u.status === "ready_for_review");
  const working = pcsps.find((u) => u.status === "uploading" || u.status === "extracting");
  const approved = pcsps.find((u) => u.status === "approved");
  if (waiting) {
    chips.push({ key: "review", text: "PCSP ready for review", tone: "action", uploadId: waiting.uploadId });
  } else if (working) {
    chips.push({ key: "working", text: "PCSP extraction running", tone: "action", uploadId: working.uploadId });
  } else if (approved) {
    if (facts.itemsWaiting > 0) {
      chips.push({
        key: "activate",
        text: `${facts.itemsWaiting} approved item${facts.itemsWaiting === 1 ? "" : "s"} not turned on yet`,
        tone: "action",
        uploadId: approved.uploadId,
      });
    } else {
      chips.push({ key: "approved", text: pcspApproval ? "PCSP extraction reviewed" : "PCSP reviewed", tone: "ok", uploadId: approved.uploadId });
    }
  } else if (!pcspApproval) {
    chips.push({ key: "none", text: "No PCSP reviewed yet", tone: "missing" });
  }
  chips.push(
    facts.physicianName
      ? { key: "physician", text: `Physician: ${facts.physicianName}`, tone: "ok" }
      : { key: "physician", text: "No physician in provider contacts", tone: "missing" },
  );
  chips.push(
    facts.activeOrders > 0
      ? { key: "orders", text: `${facts.activeOrders} physician order${facts.activeOrders === 1 ? "" : "s"} on file`, tone: "ok" }
      : { key: "orders", text: "No physician orders on file", tone: "missing" },
  );
  return chips;
}

export default function IntakeStatus({
  individualId,
  providerContacts,
  onOpenExtraction,
}: {
  individualId: string;
  providerContacts: ProviderContact[];
  onOpenExtraction?: (uploadId: string) => void;
}) {
  const { api, session, workspace } = useData();
  const docs = useMemo(() => getDocumentsApi(api), [api]);
  const visible = canUploadDocuments(session) || canReviewDocuments(session);
  const canOpenReview = canReviewDocuments(session) && !!onOpenExtraction;
  const [facts, setFacts] = useState<IntakeFacts | null>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    (async () => {
      const [uploads, orders, pcspApproval] = await Promise.all([
        docs.listUploads({ individualId }).catch(() => [] as DocumentUploadSummary[]),
        api.listPhysicianOrders(individualId).catch(() => []),
        api.getPcspAcknowledgmentApproval(individualId).catch(() => null),
      ]);
      const approved = uploads
        .filter((u) => u.documentType === "pcsp" && u.status === "approved")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      let itemsWaiting = 0;
      if (approved) {
        const extraction = await docs.getExtraction(approved.uploadId).catch(() => null);
        itemsWaiting = (extraction?.items ?? []).filter((i) => i.status === "proposed").length;
      }
      if (cancelled) return;
      setFacts({
        uploads,
        pcspApproval,
        itemsWaiting,
        activeOrders: orders.filter((o) => o.status === "active").length,
        physicianName: pickPhysicianContact(providerContacts)?.name ?? null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [api, docs, individualId, providerContacts, visible, workspace]);

  if (!visible || !facts) return null;
  return (
    <ul className="intake-status" aria-label="Intake status">
      {intakeChips(facts).map((chip) => (
        <li key={chip.key} className={`intake-chip ${chip.tone}`}>
          {chip.uploadId && canOpenReview ? (
            <button type="button" className="link-button" onClick={() => onOpenExtraction!(chip.uploadId!)}>
              {chip.text}
            </button>
          ) : (
            chip.text
          )}
        </li>
      ))}
    </ul>
  );
}
