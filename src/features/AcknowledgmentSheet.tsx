import { plainText } from "../data/plainText";
import { openBlob } from "../data/openFile";
import { useState } from "react";
import {
  Check,
  Download,
  FileText,
  LockKeyhole,
  PenLine,
  Users,
} from "lucide-react";
import { Badge, formatDateLong } from "../components";
import { useData } from "../data/DataProvider";
import { countSignatures, planSignatureLine } from "../data/planSignatures";
import { confirmingStaffIds, planStaffLine, sheetForReadiness } from "../data/planStaff";
import { downloadBlob } from "../data/openFile";
import { can, isPrivileged } from "../data/status";
import type { PacketDetail } from "../data/types";
import type { Plan } from "../domain";
import {
  buildAcknowledgmentPdf,
  packetFileName,
  sortAcknowledgmentRows,
} from "../pdf/acknowledgmentPdf";
import { agencyStateCode, siteLocationFrom } from "../data/siteAddress";
import DocumentFileActions from "./documents/DocumentFileActions";
import SignaturePad from "./SignaturePad";
import ComplyrerRecordMark from "../components/ComplyrerRecordMark";
import { formatAgencyDateTime } from "../data/agencyTime";
import { personLabel } from "../components/personLabel";

export default function AcknowledgmentSheet({
  detail,
  document,
  onClose,
}: {
  detail: PacketDetail;
  /** The PCSP this sheet is for, when this viewer can read documents. */
  document?: Plan;
  onClose: () => void;
}) {
  const { api, session, workspace, refresh } = useData();
  const [error, setError] = useState("");
  const [legalName, setLegalName] = useState(session?.fullName ?? "");
  const [mark, setMark] = useState("");
  const [extraUser, setExtraUser] = useState(workspace?.staff[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const myRow = detail.rows.find((row) => row.userId === session?.userId);
  const canManage =
    session != null &&
    isPrivileged(session.role) &&
    can(session, "acknowledgments.manage");

  // F-541-2: the same sentence the chart's Staff readiness shows.
  const confirming =
    canManage && workspace && detail.packet.status === "open"
      ? confirmingStaffIds(
          workspace.planStacks.find((row) => row.individualId === detail.packet.individualId)?.currentHouseStaffIds,
          workspace.staff,
        )
      : null;

  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="ack-sheet">
      <div className="ack-header">
        <Badge status={detail.packet.status === "open" ? "Open" : "Archived"} />
        <span>{detail.version.versionLabel}</span>
      </div>
      <h2 className="detail-title">{detail.packet.whatAcknowledging}</h2>
      <dl className="ack-meta">
        <div>
          <dt>Agency</dt>
          <dd>{session?.agencyName}</dd>
        </div>
        <div>
          <dt>Individual</dt>
          <dd>{plainText(detail.individual.fullName)}</dd>
        </div>
        <div>
          <dt>Date of birth</dt>
          <dd>{formatDateLong(detail.individual.dateOfBirth)}</dd>
        </div>
        <div>
          <dt>Start date</dt>
          <dd>{formatDateLong(detail.packet.startsOn)}</dd>
        </div>
        <div>
          <dt>End date</dt>
          <dd>
            {detail.packet.endsOn ? formatDateLong(detail.packet.endsOn) : "Not recorded on this document"}
          </dd>
        </div>
        <div>
          <dt>Signatures</dt>
          <dd>{planSignatureLine(countSignatures(detail.rows))}</dd>
        </div>
      </dl>
      <p className="form-help">
        This sheet is for the PCSP document: staff who work with {plainText(detail.individual.fullName)}, and their managers.
        Staff confirm the published ISP data separately, on the chart.
      </p>
      {confirming && (
        <p className="ack-count-line">{planStaffLine(sheetForReadiness(detail.rows), confirming)}</p>
      )}
      {document && <DocumentFileActions plan={document} />}
      <div className="table-scroll">
        <table data-stack="">
          <thead>
            <tr>
              <th>Staff member</th>
              <th>Signature</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {sortAcknowledgmentRows(detail.rows).map((row) => (
              <tr key={row.id}>
                <td>
                  {row.staffName}
                  {row.addedManually ? (
                    <span className="cell-sub">Added for this sheet</span>
                  ) : null}
                </td>
                <td data-label="Signature">{row.signedAt ? row.signatureName : "Pending"}</td>
                <td data-label="Date">
                  {row.signedAt
                    ? formatAgencyDateTime(row.signedAt, { year: true })
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail.version.storagePath && myRow && !myRow.signedAt && (
        <button
          className="button"
          onClick={() =>
            run(async () => {
              await api.markOpened(myRow.id);
              const file = await api.getDocumentFile(detail.version.id);
              if (file) {
                openBlob("PCSP.pdf", file);
              }
            })
          }
        >
          <FileText size={16} /> Open PCSP to review
        </button>
      )}
      {myRow && !myRow.signedAt && detail.packet.status === "open" && (
        <div className="ack-sign">
          <h3 className="section-label">Your signature</h3>
          <p className="form-help">
            Review the plan first. Signing records your legal name, mark, and
            the time. Managers cannot sign this row for you.
          </p>
          <label className="form-label">
            Legal name
            <input
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
            />
          </label>
          <SignaturePad onChange={setMark} />
          <button
            className="button primary full"
            onClick={() =>
              run(() => api.signRow(myRow.id, legalName, mark))
            }
          >
            <PenLine size={16} /> Sign acknowledgment
          </button>
        </div>
      )}
      {myRow?.signedAt && (
        <div className="evidence-confirmed">
          <Check size={20} />
          <div>
            <strong>You signed this sheet</strong>
            <p>{formatAgencyDateTime(myRow.signedAt, { year: true })}</p>
          </div>
        </div>
      )}
      {canManage && detail.packet.status === "open" && (
        <div className="ack-manage">
          <h3 className="section-label">Staff list</h3>
          <p className="form-help">
            Adds staff who work with {plainText(detail.individual.fullName)} now and are not on this sheet yet. Nobody is removed.
          </p>
          <button
            className="button"
            onClick={() => run(() => api.updatePacketRoster(detail.packet.id))}
          >
            <Users size={16} aria-hidden="true" /> Update staff list
          </button>
          <h3 className="section-label">Add a one-off signer</h3>
          <p className="form-help">
            Use this for a trainer or floater who must sign this version without
            changing their standing assignment.
          </p>
          <label className="form-label">
            Staff member
            <select
              value={extraUser}
              onChange={(e) => setExtraUser(e.target.value)}
            >
              {workspace?.staff.map((member) => (
                <option key={member.id} value={member.id}>
                  {personLabel(member, workspace.staff)}
                </option>
              ))}
            </select>
          </label>
          <label className="form-label">
            Reason
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Covering Cedar House this week"
            />
          </label>
          <button
            className="button"
            onClick={() =>
              run(() => api.addPacketSigner(detail.packet.id, extraUser, reason))
            }
          >
            Add to this sheet
          </button>
        </div>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        {detail.packet.status !== "open" && (
          <span className="quiet-note">
            <LockKeyhole size={14} /> Archived sheets stay complete. A newer
            PCSP creates a new roster.
          </span>
        )}
        <button
          className="button primary"
          onClick={() => {
            const liveSite = workspace?.sites.find((row) => row.id === detail.site.id);
            const pdf = buildAcknowledgmentPdf(
              session?.agencyName ?? "Agency",
              detail,
              workspace?.branding.logoUrl,
              siteLocationFrom(
                liveSite ?? detail.site,
                agencyStateCode(null, session?.agencyCode),
              ),
              session?.agencyIdentity,
            );
            downloadBlob(packetFileName(detail), pdf.output("blob"));
          }}
        >
          <Download size={16} /> Export acknowledgment sheet
        </button>
        <button className="button" onClick={onClose}>
          Close
        </button>
      </div>
      <ComplyrerRecordMark documentId={detail.packet.id} />
    </div>
  );
}
