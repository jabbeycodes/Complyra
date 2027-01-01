import { openExternal } from "../../mobile/native";
import { useEffect, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Modal, PageHeading } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import { useData } from "../../data/DataProvider";
import { furthestReminderDay } from "../../data/rules";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";
import { hasPermission } from "../../data/permissions";
import { todayIso } from "../../data/chart";
import {
  CERTIFICATE_KINDS,
  certCountdownLabel,
  daysRemaining,
  renewalFromIssue,
} from "../../data/certificates";
import StatusBadge from "../../components/StatusBadge";
import { certificateStatus } from "../../data/complianceStatus";
import type {
  ExpiringCertificate,
  StaffCertificate,
} from "../../data/types";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";
import { certificatesByStaffCopy } from "./certificatesCopy";
import CertificateReviewQueue from "./CertificateReviewQueue";
import { personLabel } from "../../components/personLabel";

// LIFEPATH-P4 (certificates): HR certificate management page — per-staff
// certificate lists with the days-remaining countdown, file upload + manual
// entry, edit/delete, and the agency-wide "expiring soon" panel.

// WS3 (accessible status system): the expiry verdict goes through the shared
// <StatusBadge> — icon shape + text label + color, never color alone. The
// existing days-remaining countdown stays as supporting detail text.
function CertBadge({ expiresOn }: { expiresOn: string }) {
  const remaining = daysRemaining(expiresOn);
  return (
    <span
      style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
    >
      <StatusBadge status={certificateStatus(expiresOn)} size="sm" />
      <span className="muted">{certCountdownLabel(remaining)}</span>
    </span>
  );
}

function CertRow({
  cert,
  staffName,
  canManage,
  onDownload,
  onEdit,
  onDelete,
}: {
  cert: StaffCertificate;
  staffName?: string;
  canManage: boolean;
  onDownload: (cert: StaffCertificate) => void;
  onEdit: (cert: StaffCertificate) => void;
  onDelete: (cert: StaffCertificate) => void;
}) {
  return (
    <div className="cert-row">
      <div className="cert-row-main">
        <strong>{cert.certName}</strong>
        <CertBadge expiresOn={cert.expiresOn} />
      </div>
      <div className="cert-row-meta muted">
        {staffName && <span>{staffName} · </span>}
        <span>
          Issued {cert.issuedOn} · Renews {cert.expiresOn}
        </span>
        {cert.fileName && <span> · {cert.fileName}</span>}
      </div>
      <div className="cert-row-actions">
        {cert.filePath && (
          <button
            type="button"
            className="text-button"
            onClick={() => onDownload(cert)}
          >
            <Download size={14} /> File
          </button>
        )}
        {canManage && (
          <>
            <button
              type="button"
              className="text-button"
              onClick={() => onEdit(cert)}
            >
              <Pencil size={14} /> Edit
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => onDelete(cert)}
            >
              <Trash2 size={14} /> Delete
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default function CertificateManager() {
  const { api, session, workspace } = useData();
  const operating = useOperatingRules(session);
  const staff = workspace?.staff ?? [];
  const canManage = Boolean(
    session && hasPermission(session, "certificates.manage"),
  );

  const [staffId, setStaffId] = useState(staff[0]?.id ?? "");
  const [certs, setCerts] = useState<StaffCertificate[]>([]);
  const [expiring, setExpiring] = useState<ExpiringCertificate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StaffCertificate | null>(null);

  const activeStaffId = staff.some((s) => s.id === staffId)
    ? staffId
    : (staff[0]?.id ?? "");

  const reads = useNewestRead();
  async function reload(quiet = false) {
    const newest = reads.start();
    if (!activeStaffId) {
      setCerts([]);
      setExpiring([]);
      setLoading(false);
      return;
    }
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    try {
      const [list, soon] = await Promise.all([
        api.listCertificates(activeStaffId),
        api.certificatesExpiringSoon(furthestReminderDay(operating.certificationReminderDays)),
      ]);
      if (!newest()) return;
      setCerts(list);
      setExpiring(soon);
    } catch (err) {
      if (quiet || !newest()) return;
      setError((err as Error).message);
    }
    setLoading(false);
  }
  useOnSavedElsewhere((kind) => {
    if (kind === "certificates") void reload(true);
  });

  useEffect(() => {
    void reload();
    return reads.drop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStaffId, operating.certificationReminderDays]);

  async function downloadFile(cert: StaffCertificate) {
    try {
      const url = await api.certificateFileUrl(cert.id);
      await openExternal(url);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(cert: StaffCertificate) {
    if (
      !(await confirmDialog({
        title: `Delete ${cert.certName} (renews ${cert.expiresOn})?`,
        body: "This cannot be undone.",
      }))
    ) {
      return;
    }
    try {
      await api.deleteCertificate(cert.id);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const selectedStaff = staff.find((s) => s.id === activeStaffId);
  // The expiring list reads the agency's furthest certificate reminder
  // (60 days by default), so the copy names that window, not a fixed one.
  const expiringWindowDays = furthestReminderDay(operating.certificationReminderDays);

  return (
    <div data-tour="certificates">
      <PageHeading title="Certificates" />
      {error && <p className="form-error">{error}</p>}

      {canManage && session && (
        <CertificateReviewQueue
          api={api}
          session={session}
          roleKeyOf={(userId) => staff.find((s) => s.id === userId)?.roleKey ?? "dsp"}
          onApproved={() => void reload()}
        />
      )}

      <section className="panel cert-expiring-panel">
        <div className="panel-heading">
          <h2>Expiring soon</h2>
          <p>Agency-wide — every certificate renewing within {expiringWindowDays} days.</p>
        </div>
        {error ? (
          <p role="alert">Certificate alerts unavailable. This is not an all-clear result.</p>
        ) : loading ? (
          <p className="muted">Loading certificates…</p>
        ) : expiring.length === 0 ? (
          <p className="muted">
            Nothing expiring within {expiringWindowDays} days. No certificate alerts in this list.
          </p>
        ) : (
          <div className="cert-list">
            {expiring.map((cert) => (
              <CertRow
                key={cert.id}
                cert={cert}
                staffName={cert.staffName}
                canManage={false}
                onDownload={downloadFile}
                onEdit={() => {}}
                onDelete={() => {}}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading cert-heading">
          <div>
            <h2>Certificates by staff</h2>
            {/* BINDER-INTEGRITY item 4: the heading promises only what this
                seat can do — manage language for certificates.manage
                holders, view language for every other seat. */}
            <p>{certificatesByStaffCopy(canManage)}</p>
          </div>
          {canManage && activeStaffId && (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus size={16} /> Add certificate
            </button>
          )}
        </div>
        <label className="form-label">
          Team member
          <select
            value={activeStaffId}
            onChange={(e) => setStaffId(e.target.value)}
          >
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {personLabel(s, staff, ["role"])} — {s.role}
              </option>
            ))}
          </select>
        </label>
        {loading ? (
          <p className="muted">Loading certificates…</p>
        ) : certs.length === 0 ? (
          <p className="muted">
            {selectedStaff
              ? `No certificates on file for ${selectedStaff.name} yet.`
              : "No staff yet."}
          </p>
        ) : (
          <div className="cert-list">
            {certs.map((cert) => (
              <CertRow
                key={cert.id}
                cert={cert}
                canManage={canManage}
                onDownload={downloadFile}
                onEdit={(c) => {
                  setEditing(c);
                  setFormOpen(true);
                }}
                onDelete={remove}
              />
            ))}
          </div>
        )}
        <ComplyrerRecordMark />
      </section>

      {formOpen && canManage && (
        <CertificateForm
          key={editing ? editing.id : "new"}
          staffName={selectedStaff?.name ?? ""}
          userId={activeStaffId}
          editing={editing}
          onClose={() => {
            setFormOpen(false);
            setEditing(null);
          }}
          onSaved={async () => {
            setFormOpen(false);
            setEditing(null);
            await reload();
          }}
        />
      )}
    </div>
  );
}

export function CertificateForm({
  staffName,
  userId,
  initialFile,
  initialKind,
  renewalYears,
  editing,
  onClose,
  onSaved,
}: {
  staffName: string;
  userId: string;
  initialFile?: File;
  /** Certificate kind to start on (e.g. filing a candidate's L1MA upload). */
  initialKind?: string;
  /** Fixed renewal cycle for this kind; the renewal date follows the issue date. Omit when the printed expiry governs. */
  renewalYears?: number;
  editing: StaffCertificate | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { api } = useData();
  const [kind, setKind] = useState(editing?.certName ?? initialKind ?? "CPR");
  // A kind outside the fixed list (e.g. "Driver's License") starts on
  // "Other…" with its name filled in, instead of showing CPR.
  const [customName, setCustomName] = useState(
    editing && !CERTIFICATE_KINDS.includes(editing.certName as "CPR")
      ? editing.certName
      : !editing && initialKind && !CERTIFICATE_KINDS.includes(initialKind as "CPR")
        ? initialKind
        : "",
  );
  const [issuedOn, setIssuedOn] = useState(
    editing?.issuedOn ?? (initialFile ? "" : todayIso().slice(0, 4) + "-01-01"),
  );
  const [expiresOn, setExpiresOn] = useState(
    editing?.expiresOn ?? (initialFile ? "" : todayIso().slice(0, 4) + "-12-31"),
  );
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isCustom = !CERTIFICATE_KINDS.includes(kind as "CPR");

  function changeIssuedOn(next: string) {
    // A fixed cycle fills the renewal date until HR types their own.
    if (renewalYears && !editing) {
      const previous = renewalFromIssue(issuedOn, renewalYears);
      if (!expiresOn || expiresOn === previous) setExpiresOn(renewalFromIssue(next, renewalYears) ?? expiresOn);
    }
    setIssuedOn(next);
  }
  const certName = isCustom ? customName.trim() : kind;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!certName) {
      setError("Enter the certificate name.");
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await api.updateCertificate(editing.id, {
          certName,
          issuedOn,
          expiresOn,
        });
      } else if (file) {
        await api.uploadCertificateFile({
          userId,
          file,
          certName,
          issuedOn,
          expiresOn,
        });
      } else {
        await api.addCertificate({ userId, certName, issuedOn, expiresOn });
      }
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        editing
          ? `Edit certificate — ${staffName}`
          : `Add certificate — ${staffName}`
      }
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <p className="form-help">
          Attach a scan of the certificate or enter the details manually —
          either way the renewal countdown starts from the renewal date.
        </p>
        {!editing && initialKind && (
          <p className="form-help">
            {renewalYears
              ? `${initialKind} renews every ${renewalYears} years, so the renewal date follows the issue date. Check it against the certificate.`
              : `Enter the expiry date printed on the ${initialKind} certificate.`}
          </p>
        )}
        <div className="form-grid">
          <label className="form-label">
            Certificate
            <select
              value={CERTIFICATE_KINDS.includes(kind as "CPR") ? kind : "Other"}
              onChange={(e) => setKind(e.target.value)}
            >
              {CERTIFICATE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
              <option value="Other">Other…</option>
            </select>
          </label>
          {isCustom && (
            <label className="form-label">
              Certificate name
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="e.g. First Aid"
                required={isCustom}
              />
            </label>
          )}
          <label className="form-label">
            Issue date
            <input
              type="date"
              value={issuedOn}
              onChange={(e) => changeIssuedOn(e.target.value)}
              required
            />
          </label>
          <label className="form-label">
            Renewal date
            <input
              type="date"
              value={expiresOn}
              onChange={(e) => setExpiresOn(e.target.value)}
              required
            />
          </label>
        </div>
        {initialFile && <p className="form-help">{initialFile.name} is attached.</p>}
        {!editing && (
          <label className="form-label">
            Certificate scan (optional — PDF or image, up to 10 MB)
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        )}
        {editing?.fileName && (
          <p className="form-help">
            <Upload size={14} /> {editing.fileName} is attached. Editing keeps
            the file.
          </p>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Add certificate"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
