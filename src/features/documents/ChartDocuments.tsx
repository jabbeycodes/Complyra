/**
 * T598: the Individual chart's own Documents region.
 *
 * Before, the chart's "Documents" jump landed on the cover-page / PCSP
 * stack, so a chart had no place that listed the person's documents or
 * showed where a signature link stood. This region shows both:
 *
 *  - Document records: every document filed for this Individual (PCSPs,
 *    physician orders, other uploads), with version, status, effective
 *    date and upload date.
 *  - Private signing links (D37): signatures from the person or their
 *    guardian go by a one-time private link from the consent packet. The
 *    region lists each packet's link state and jumps to the packet, where
 *    the link is sent or sent again.
 *
 * Reads only what the chart already may read (workspace plans are scoped
 * to the caller; packets use the same visibility rule as the Consents
 * section).
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Eye, FileText, PenLine, Search, Send, TimerOff, type LucideIcon } from "lucide-react";
import { Badge } from "../../components";
import "./chartDocuments.css";
import { useData } from "../../data/DataProvider";
import { canSeeConsents } from "../../data/consents";
import { centralTodayIso } from "../../data/menuRecords";
import type { ConsentPacket } from "../../data/consentPackets";
import ExpiryNote from "./ExpiryNote";
import DocumentFileActions, { EarlierNameNote } from "./DocumentFileActions";
import {
  documentDateLabel, documentMatches, plansForIndividual, signingLinkLabels, signingLinkState, type SigningLinkState,
} from "./documentRecords";

const linkIcons: Record<SigningLinkState, LucideIcon> = {
  not_sent: PenLine,
  sent: Send,
  opened: Eye,
  expired: TimerOff,
  signed: CheckCircle2,
};

export default function ChartDocuments({ individualId, personName, onOpenConsents }: {
  individualId: string;
  personName: string;
  /** Scroll to the chart's consent packet, where links are sent. */
  onOpenConsents: () => void;
}) {
  const { api, session, workspace } = useData();
  const role = session?.roleKey ?? "";
  const seesLinks = canSeeConsents(role) && role !== "dsp";
  const [query, setQuery] = useState("");
  const [packets, setPackets] = useState<ConsentPacket[] | null>(null);

  useEffect(() => {
    if (!seesLinks) return;
    let live = true;
    api.listConsentPackets().then(
      (rows) => { if (live) setPackets(rows.filter((row) => row.individualId === individualId)); },
      () => { if (live) setPackets([]); },
    );
    return () => { live = false; };
  }, [api, individualId, seesLinks]);

  const records = plansForIndividual(workspace?.plans ?? [], individualId, personName);
  const search = query.trim();
  const found = search ? records.filter((plan) => documentMatches(plan, search, centralTodayIso())) : records;
  const links = (packets ?? [])
    .map((packet) => ({ packet, state: signingLinkState(packet) }))
    .filter((row): row is { packet: ConsentPacket; state: SigningLinkState } => row.state != null);

  return (
    <section className="chart-widget chart-documents" id="chart-documents" aria-labelledby="chart-documents-heading">
      <h2 id="chart-documents-heading">Documents</h2>
      <p className="muted">{personName}’s documents, and where each private signing link stands.</p>

      <h3 className="section-label">Document records</h3>
      {records.length > 0 && (
        <div className="chart-documents-find" role="search" aria-label="Document records">
          <label className="chart-documents-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search this person’s documents"
              placeholder="Search name or expiry"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {search && (
            <>
              <span role="status">{`${found.length} of ${records.length} ${records.length === 1 ? "document" : "documents"}`}</span>
              <button type="button" className="button" onClick={() => setQuery("")}>Clear search</button>
            </>
          )}
        </div>
      )}
      {records.length === 0 ? (
        <p className="muted chart-documents-empty">
          No documents are filed for {personName} yet. A PCSP or physician order added under Documents shows here.
        </p>
      ) : found.length === 0 ? (
        <p className="muted chart-documents-empty">
          No documents match “{search}”.
          {/expir/i.test(search) ? " Only documents with a recorded expiry date can be found this way." : ""}
        </p>
      ) : (
        <ul className="chart-documents-list">
          {found.map((plan) => (
            <li key={plan.id}>
              <FileText size={20} aria-hidden="true" />
              <span className="chart-documents-main">
                <strong>{plan.name}</strong>
                <span className="muted">
                  {plan.version} · Effective {documentDateLabel(plan.effective)}
                  {plan.uploadedAt ? ` · Uploaded ${documentDateLabel(plan.uploadedAt)}` : ""}
                </span>
                <ExpiryNote plan={plan} />
                <EarlierNameNote plan={plan} />
              </span>
              <Badge status={plan.status} />
              <DocumentFileActions plan={plan} />
            </li>
          ))}
        </ul>
      )}

      {seesLinks && (
        <>
          <h3 className="section-label">Private signing links</h3>
          <p className="muted">
            The person or their guardian signs by a one-time private link from the consent packet. No account is needed.
          </p>
          {packets === null ? (
            <p className="muted">Loading signing links…</p>
          ) : links.length === 0 ? (
            <p className="muted chart-documents-empty">No consent packet has been prepared for {personName} yet.</p>
          ) : (
            <ul className="chart-documents-list">
              {links.map(({ packet, state }) => {
                const Icon = linkIcons[state];
                return (
                  <li key={packet.id}>
                    <PenLine size={20} aria-hidden="true" />
                    <span className="chart-documents-main">
                      <strong>Consent packet{packet.snapshot?.signerName ? ` for ${packet.snapshot.signerName}` : ""}</strong>
                      <span className={`chart-documents-state ${state}`}>
                        <Icon size={16} aria-hidden="true" /> {signingLinkLabels[state]}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" className="button chart-documents-action" onClick={onOpenConsents}>
            <Send size={16} aria-hidden="true" />{" "}
            {links.length === 0 ? "Prepare a consent packet" : "Send or resend a signing link"}
          </button>
        </>
      )}
    </section>
  );
}
