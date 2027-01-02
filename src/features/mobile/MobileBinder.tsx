import { agencyDay } from "../../data/agencyDay";
import { useCallback, useEffect, useState } from "react";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { HrStore } from "../../data/hrStore";
import {
  BINDER_STATUS_LABELS,
  deriveBinder,
  type BinderDocument,
  type BinderEvidence,
  type DerivedBinder,
  type EmergencyContactInput,
  type StaffEmergencyContact,
} from "../../data/newHireBinder";
import {
  assembleReadinessEvidence,
  readinessSharedReads,
  type ReadinessApi,
} from "../../data/staffReadiness";
import { todayIso } from "../../data/chart";
import { BinderAsk, useBinderAsks } from "../newHireBinder/BinderAsk";
import { BinderRowError, type RowError } from "../newHireBinder/BinderRowError";
import { actsAsBinderHr } from "../newHireBinder/binderHr";
import { walletCapableItem } from "../newHireBinder/binderIdentity";
import BinderDonut from "../newHireBinder/BinderDonut";
import { binderDonutSegments, binderStatusCounts } from "../newHireBinder/binderBoardStats";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { useData } from "../../data/DataProvider";
import { binderFile } from "../newHireBinder/binderPrint";
import {
  canEditObtainedDate,
  obtainedDateForUpload,
  obtainedDateNeedsSave,
  obtainedDateShown,
} from "../newHireBinder/obtainedDate";

/**
 * Mobile New Hire Binder — the signed-in staff member's own binder,
 * assembled exactly like the desktop Binder tab's self mode: linked
 * items derive live from their systems of record (certificates,
 * training profile, document acknowledgments), wallet documents are
 * uploaded here and verified by HR on the desktop board. The employee
 * sees each item's status in words — missing, on file (awaiting
 * verification), verified, returned with HR's note — and can replace a
 * document from the phone. Verification itself stays with HR
 * (certificates.manage) on the desktop board.
 */
export default function MobileBinder({
  api,
  store,
  session,
  onBack,
}: {
  api: ComplyraApi;
  store: HrStore;
  session: SessionUser;
  onBack: () => void;
}) {
  const { workspace } = useData();
  const [derived, setDerived] = useState<DerivedBinder | null>(null);
  const [contact, setContact] = useState<StaffEmergencyContact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rowError, setRowError] = useState<RowError | null>(null);
  const [busy, setBusy] = useState(false);
  const [obtainedDates, setObtainedDates] = useState<Record<string, string>>({});
  const [editingContact, setEditingContact] = useState(false);
  const [contactForm, setContactForm] = useState<EmergencyContactInput>({
    contactName: "",
    relationship: "",
    phone: "",
    alternatePhone: "",
    address: "",
  });
  const subjectId = session.userId;
  // Same verify gate as the desktop binder: only a verifier may change the
  // date on a verified file.
  const canVerify = actsAsBinderHr(session);
  const canUpload = session.roleKey !== "auditor";
  // T779: what HR asked this person for. Re-read whenever the binder is.
  const asks = useBinderAsks(store, subjectId, derived);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // HR P0: the same shared evidence assembly as the desktop binder and
      // the readiness verdict (certificate records HR entered included).
      const binderRow = await store.getBinder(subjectId, session.roleKey);
      const assembled = await assembleReadinessEvidence(
        store,
        api as unknown as ReadinessApi,
        subjectId,
        session.roleKey,
        readinessSharedReads(store),
        { binder: binderRow, withPerformance: true },
      );
      const contactRow = assembled.binderEvidence.emergencyContact;
      const bundle: BinderEvidence = assembled.binderEvidence;
      setDerived(deriveBinder(binderRow, bundle, todayIso()));
      setContact(contactRow);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your binder.");
    } finally {
      setLoading(false);
    }
  }, [api, store, subjectId, session.roleKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const upload = async (itemKey: string, withObtainedDate: boolean, file: File) => {
    setBusy(true);
    setError("");
    setRowError(null);
    try {
      await store.uploadBinderDocument({
        staffId: subjectId,
        itemKey,
        file,
        // Nothing typed → the store keeps the date already on file.
        obtainedOn: withObtainedDate ? obtainedDateForUpload(obtainedDates[itemKey]) : null,
        uploaderName: session.fullName,
      });
      clearObtainedDraft(itemKey);
      await load();
    } catch (err) {
      setRowError({ itemKey, message: err instanceof Error ? err.message : "Could not upload the document." });
    } finally {
      setBusy(false);
    }
  };

  const clearObtainedDraft = (key: string) =>
    setObtainedDates((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  // BINDER-INTEGRITY item 1: a date entered on a file already on file is
  // saved on its own — it no longer waits for an upload that never comes.
  const saveObtainedDate = async (doc: BinderDocument, key: string) => {
    const draft = obtainedDates[key];
    if (!obtainedDateNeedsSave(draft, doc)) return;
    setBusy(true);
    setError("");
    setRowError(null);
    try {
      await store.setBinderDocumentObtainedOn(doc.id, obtainedDateForUpload(draft) ?? null);
      clearObtainedDraft(key);
      await load();
    } catch (err) {
      setRowError({ itemKey: key, message: err instanceof Error ? err.message : "Could not save the obtained date." });
    } finally {
      setBusy(false);
    }
  };

  const saveContact = async () => {
    setBusy(true);
    setError("");
    setRowError(null);
    try {
      await store.saveEmergencyContact(subjectId, contactForm);
      setEditingContact(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the emergency contact.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ My Hub
      </button>
      <h3 className="msh-pass-title">New Hire Binder</h3>
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      {loading && <p className="msh-empty">Loading your binder…</p>}
      {derived && (
        <>
          <BinderDonut
            segments={binderDonutSegments(binderStatusCounts(derived))}
            total={derived.totalItems}
            percent={derived.percentComplete}
            label="My New Hire Binder"
          />
          <p className="msh-status-text">
            {derived.percentComplete}% complete · {derived.satisfiedItems} of{" "}
            {derived.totalItems} required items satisfied
            {derived.awaitingVerification > 0
              ? ` · ${derived.awaitingVerification} awaiting verification`
              : ""}
          </p>
          <div className="print-download-row">
            <PrintDownloadButtons
              what="your binder"
              className="msh-button secondary"
              load={() => binderFile(
                { agencyName: session.agencyName, logoUrl: workspace?.branding?.logoUrl },
                { staffName: session.fullName, roleKey: session.roleKey, derived },
              )}
            />
          </div>
          {derived.sections.map((section) => (
            <div key={section.section.key}>
              <h4 className="msh-day-heading">{section.section.title}</h4>
              <div className="msh-list">
                {section.items.map((row) => {
                  const doc = row.document;
                  return (
                    <div key={row.item.key} className="msh-row static">
                      <span className="msh-row-main">
                        <strong>{row.item.label}</strong>
                        <small className="msh-status-text">
                          {BINDER_STATUS_LABELS[row.status]}
                          {row.required ? "" : " · Optional"}
                        </small>
                        {row.note && <small>{row.note}</small>}
                        {doc && (
                          <small>
                            {doc.fileName} · uploaded {agencyDay(doc.uploadedAt)}
                            {doc.status === "verified" &&
                              ` · Verified by ${doc.verifiedByName ?? "HR"} on ${doc.verifiedAt?.slice(0, 10) ?? ""}`}
                            {doc.status === "returned" &&
                              ` · Returned: ${doc.returnNote ?? "HR asked for a new copy"}`}
                            {doc.status === "on_file" &&
                              " · On file — awaiting verification"}
                          </small>
                        )}
                        <BinderAsk row={row} asks={asks} mode="self" staffName={session.fullName} />
                        {/* T779: the license row takes a copy here too, as on the desktop. */}
                        {walletCapableItem(row.item) && (
                          <>
                            {row.item.withObtainedDate && (
                              <label className="msh-field">
                                <span>Obtained</span>
                                <input
                                  type="date"
                                  value={obtainedDateShown(obtainedDates[row.item.key], doc)}
                                  disabled={busy || !canEditObtainedDate(doc, canUpload, canVerify)}
                                  onChange={(event) =>
                                    setObtainedDates((prev) => ({
                                      ...prev,
                                      [row.item.key]: event.target.value,
                                    }))
                                  }
                                  onBlur={() => {
                                    if (doc) void saveObtainedDate(doc, row.item.key);
                                  }}
                                />
                              </label>
                            )}
                            <label className="msh-chip-button msh-upload-label">
                              {doc ? "Replace document" : row.item.kind === "certificate" ? "Upload a copy" : "Upload document"}
                              <input
                                type="file"
                                accept="application/pdf,image/png,image/jpeg"
                                hidden
                                disabled={busy}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = "";
                                  if (file) {
                                    void upload(row.item.key, Boolean(row.item.withObtainedDate), file);
                                  }
                                }}
                              />
                            </label>
                          </>
                        )}
                        <BinderRowError error={rowError} itemKey={row.item.key} />
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          <h4 className="msh-day-heading">Emergency contact</h4>
          {!editingContact ? (
            <div className="msh-list">
              <div className="msh-row static">
                <span className="msh-row-main">
                  {contact ? (
                    <>
                      <strong>{contact.contactName}</strong>
                      <small>
                        {contact.relationship} · {contact.phone}
                        {contact.alternatePhone ? ` · ${contact.alternatePhone}` : ""}
                        {contact.address ? ` · ${contact.address}` : ""}
                      </small>
                    </>
                  ) : (
                    <>
                      <strong>No emergency contact on file</strong>
                      <small>Add one so the agency can reach your person.</small>
                    </>
                  )}
                  <span className="msh-row-actions">
                    <button
                      type="button"
                      className="msh-chip-button"
                      onClick={() => {
                        setContactForm({
                          contactName: contact?.contactName ?? "",
                          relationship: contact?.relationship ?? "",
                          phone: contact?.phone ?? "",
                          alternatePhone: contact?.alternatePhone ?? "",
                          address: contact?.address ?? "",
                        });
                        setEditingContact(true);
                      }}
                    >
                      {contact ? "Update contact" : "Add contact"}
                    </button>
                  </span>
                </span>
              </div>
            </div>
          ) : (
            <form
              className="msh-record-card"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) void saveContact();
              }}
            >
              {(
                [
                  ["contactName", "Contact name"],
                  ["relationship", "Relationship"],
                  ["phone", "Phone"],
                  ["alternatePhone", "Alternate phone (optional)"],
                  ["address", "Address (optional)"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="msh-field">
                  <span>{label}</span>
                  <input
                    type="text"
                    required={key !== "alternatePhone" && key !== "address"}
                    value={contactForm[key] ?? ""}
                    onChange={(event) =>
                      setContactForm({ ...contactForm, [key]: event.target.value })
                    }
                  />
                </label>
              ))}
              <div className="msh-form-actions">
                <button
                  type="button"
                  className="msh-button secondary"
                  onClick={() => setEditingContact(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="msh-button primary" disabled={busy}>
                  Save contact
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
