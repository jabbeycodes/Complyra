import { openExternal } from "../../mobile/native";
import { useEffect, useState } from "react";
import { useSavesElsewhere } from "../../data/savedElsewhere";
import { Download } from "lucide-react";
import { Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import { InitialsField } from "../signatures/SignatureField";
import { certificatePayload } from "../signatures/documentPayloads";
import {
  certCountdownLabel,
  daysRemaining,
} from "../../data/certificates";
import StatusBadge from "../../components/StatusBadge";
import { certificateStatus } from "../../data/complianceStatus";
import type { StaffCertificate } from "../../data/types";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";

// LIFEPATH-P4 (certificates): the certificates section surfaced on the staff
// profile — cert name, issued/renewal dates, days-remaining countdown, and a
// download link for the attached file.

export default function StaffCertificatesModal({
  staffName,
  userId,
  onClose,
}: {
  staffName: string;
  userId: string;
  onClose: () => void;
}) {
  const { api, session } = useData();
  const [certs, setCerts] = useState<StaffCertificate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const savedElsewhere = useSavesElsewhere("certificates");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.listCertificates(userId);
        if (!cancelled) {
          setCerts(list);
          setError("");
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, userId, savedElsewhere]);

  async function downloadFile(cert: StaffCertificate) {
    try {
      const url = await api.certificateFileUrl(cert.id);
      await openExternal(url);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Modal title={`Certificates — ${staffName}`} onClose={onClose} wide>
      {loading ? (
        <p className="muted">Loading certificates…</p>
      ) : error ? (
        <p className="form-error">{error}</p>
      ) : certs.length === 0 ? (
        <p className="muted">No certificates on file for {staffName}.</p>
      ) : (
        <div className="cert-list">
          {certs.map((cert) => {
            return (
              <div className="cert-row" key={cert.id}>
                <div className="cert-row-main">
                  <strong>{cert.certName}</strong>
                  {/* WS3 (accessible status system): shared status badge —
                      icon + label + color, never color alone. */}
                  <StatusBadge
                    status={certificateStatus(cert.expiresOn)}
                    size="sm"
                  />
                  <span className="muted">
                    {certCountdownLabel(daysRemaining(cert.expiresOn))}
                  </span>
                </div>
                <div className="cert-row-meta muted">
                  Issued {cert.issuedOn} · Renews {cert.expiresOn}
                  {cert.fileName && ` · ${cert.fileName}`}
                </div>
                {cert.filePath && (
                  <div className="cert-row-actions">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => downloadFile(cert)}
                    >
                      <Download size={14} /> Download file
                    </button>
                  </div>
                )}
                <InitialsField
                  documentType="certificate"
                  documentId={cert.id}
                  fieldName="staff_ack"
                  label="Staff acknowledgment"
                  documentTitle={cert.certName}
                  getDocumentPayload={() => certificatePayload(cert)}
                  canAct={session?.userId === cert.userId}
                />
              </div>
            );
          })}
        </div>
      )}
      <ComplyrerRecordMark />
    </Modal>
  );
}
