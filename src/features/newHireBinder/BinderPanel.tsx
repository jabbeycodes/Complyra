/**
 * New Hire Binder — Employee Hub tab (founder commission 2026-10-30).
 *
 * One binder per staff member: linked items (certificates, the training
 * checklist, document acknowledgments) derive live from their systems of
 * record; wallet documents are uploaded here and verified by HR.
 *
 * Modes:
 *  - Self: the signed-in staff member sees their own binder, uploads
 *    their documents, and jumps off to sign acknowledgments.
 *  - Team: viewers with hub.view_team (plus HR and auditors) can pick
 *    any staff member. Verifying, returning and asking for a copy follow
 *    actsAsBinderHr (certificates.manage, administrators, HR). Auditors
 *    are read-only: no upload, verify, or edit controls.
 */
import { openExternal } from "../../mobile/native";
import { openBlob } from "../../data/openFile";
import { isIdentityDocumentKey } from "../../data/documentClasses";
import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Check, Eye, Link2, Pencil, RotateCcw, Upload, Users } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { todayIso } from "../../data/chart";
import type { HrStore } from "../../data/hrStore";
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import {
  BINDER_STATUS_LABELS,
  deriveBinder,
  type BinderDocument,
  type BinderEvidence,
  type BinderItemStatus,
  type DerivedBinder,
  type DerivedBinderItem,
  type EmergencyContactInput,
  type StaffBinder,
  type StaffEmergencyContact,
} from "../../data/newHireBinder";
import {
  assembleReadinessEvidence,
  readinessSharedReads,
  type ReadinessApi,
} from "../../data/staffReadiness";
import StaffCertificatesModal from "../certificates/StaffCertificatesModal";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import BinderDonut from "./BinderDonut";
import { binderFile } from "./binderPrint";
import { DocumentRequestSummary, ShareLinkBox } from "../candidates/CandidateRecord";
import { binderRequestField, useBinderRequests } from "./useBinderRequests";
import { BinderAsk, useBinderAsks } from "./BinderAsk";
import { BinderRowError, type RowError } from "./BinderRowError";
import { actsAsBinderHr } from "./binderHr";
import { misfiledCopyFor, walletCapableItem } from "./binderIdentity";
import {
  canEditObtainedDate,
  obtainedDateForUpload,
  obtainedDateNeedsSave,
  obtainedDateShown,
} from "./obtainedDate";
import {
  binderDonutSegments,
  binderStatusCounts,
} from "./binderBoardStats";
import { hubStaffLabel } from "../employeeHub/staffRoster";
import type { HubStaffEntry } from "../employeeHub/EmployeeHubPage";

const STATUS_BADGE: Record<BinderItemStatus, string> = {
  verified: "badge on-track",
  on_file: "badge on-track",
  due_soon: "badge due-soon",
  in_progress: "badge due-soon",
  missing: "badge overdue",
  returned: "badge overdue",
  expired: "badge expired",
  informational: "badge",
};

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function BinderTab({
  session,
  store,
  staffList,
  onJumpToTab,
  initialSubjectId,
  onOpenPerformance,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  onJumpToTab: (tabId: string) => void;
  /** Open on this staff member (the board's "Open binder" jump). */
  initialSubjectId?: string;
  /** Jump to the Performance tab for this staff member (build 3). */
  onOpenPerformance?: (staffId: string) => void;
}) {
  const { api, workspace } = useData();
  const isAuditor = session.roleKey === "auditor";
  const canViewTeam =
    hasPermission(session, "hub.view_team") ||
    session.roleKey === "hr" ||
    isAuditor;
  // One rule for verifying, returning and asking, so they cannot drift apart.
  const canVerify = actsAsBinderHr(session);
  const canReadCerts =
    hasPermission(session, "certificates.manage") ||
    hasPermission(session, "hr.view_staff");
  const readOnly = isAuditor;

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? session.userId);
  const subject = useMemo<HubStaffEntry>(
    () =>
      staffList.find((s) => s.userId === subjectId) ?? {
        userId: session.userId,
        fullName: session.fullName,
        email: "",
        roleKey: session.roleKey,
        siteId: null,
      },
    [staffList, subjectId, session],
  );
  const isSelf = subjectId === session.userId;
  const canUpload = !readOnly && (isSelf || canVerify || canViewTeam);

  const [binder, setBinder] = useState<StaffBinder | null>(null);
  const [derived, setDerived] = useState<DerivedBinder | null>(null);
  const [contact, setContact] = useState<StaffEmergencyContact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rowError, setRowError] = useState<RowError | null>(null);
  const [busy, setBusy] = useState(false);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [returnNote, setReturnNote] = useState("");
  const [showCerts, setShowCerts] = useState(false);
  const [editingContact, setEditingContact] = useState(false);
  const [contactForm, setContactForm] = useState<EmergencyContactInput>({
    contactName: "",
    relationship: "",
    phone: "",
    alternatePhone: "",
    address: "",
  });
  const [obtainedDates, setObtainedDates] = useState<Record<string, string>>({});
  const [reloadKey, setReloadKey] = useState(0);
  // T569: secure-link requests for identity rows (HR, hires from Candidate intake).
  const requests = useBinderRequests(session, subjectId);
  // T779: in-app requests, for every staff member.
  const asks = useBinderAsks(store, subjectId, reloadKey);
  const askMode = isSelf ? "self" as const
    : canVerify ? "hr" as const : null;
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setRowError(null);
    (async () => {
      try {
        // HR P0: the binder reads its evidence through the readiness
        // engine's shared assembly, so a binder row and the READY / NOT
        // READY verdict can never read different records (H-19: the
        // certificate records HR entered are merged in for the self-view).
        const binderRow = await store.getBinder(subjectId, subject.roleKey);
        const assembled = await assembleReadinessEvidence(
          store,
          api as unknown as ReadinessApi,
          subjectId,
          subject.roleKey,
          readinessSharedReads(store),
          { binder: binderRow, withPerformance: true },
        );
        if (cancelled) return;
        const contactRow = assembled.binderEvidence.emergencyContact;
        const bundle: BinderEvidence = assembled.binderEvidence;
        setBinder(binderRow);
        setContact(contactRow);
        setDerived(deriveBinder(binderRow, bundle, todayIso()));
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(errMessage(err, "Could not load the binder."));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, api, subjectId, reloadKey]);

  const reload = () => setReloadKey((k) => k + 1);

  /** `itemKey`: the row whose button was pressed, so a failure is said there. */
  const run = async (fn: () => Promise<void>, fallback: string, itemKey?: string) => {
    setBusy(true);
    setError("");
    setRowError(null);
    try {
      await fn();
      reload();
    } catch (err) {
      const message = errMessage(err, fallback);
      if (itemKey) setRowError({ itemKey, message });
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  const upload = (item: DerivedBinderItem, file: File) =>
    run(async () => {
      await store.uploadBinderDocument({
        staffId: subjectId,
        itemKey: item.item.key,
        file,
        // Nothing typed → the store keeps the date already on file.
        obtainedOn: item.item.withObtainedDate
          ? obtainedDateForUpload(obtainedDates[item.item.key])
          : null,
        uploaderName: session.fullName,
      });
      clearObtainedDraft(item.item.key);
    }, "Could not upload the document.", item.item.key);

  const clearObtainedDraft = (key: string) =>
    setObtainedDates((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  // BINDER-INTEGRITY item 1: a date entered on a file already on file is
  // saved on its own — it no longer waits for an upload that never comes.
  const saveObtainedDate = (doc: BinderDocument, key: string) => {
    const draft = obtainedDates[key];
    if (!obtainedDateNeedsSave(draft, doc)) return;
    void run(async () => {
      await store.setBinderDocumentObtainedOn(doc.id, obtainedDateForUpload(draft) ?? null);
      clearObtainedDraft(key);
    }, "Could not save the obtained date.", key);
  };

  // T570: a license copy filed in another slot (often the MVR) is copied
  // into the license slot. Identity-class files come through the
  // authenticated route; others through their short-lived link.
  const copyIntoSlot = (item: DerivedBinderItem, doc: BinderDocument) =>
    run(async () => {
      let blob: Blob | null = null;
      if (isIdentityDocumentKey(doc.itemKey)) {
        blob = (await store.getBinderDocumentFile(doc.id))?.blob ?? null;
      } else {
        const url = await store.getBinderDocumentFileUrl(doc.id);
        if (url) blob = await (await fetch(url)).blob();
      }
      if (!blob) throw new Error("That file could not be read. Download it and upload it here instead.");
      await store.uploadBinderDocument({
        staffId: subjectId,
        itemKey: item.item.key,
        file: new File([blob], doc.fileName, { type: doc.mimeType || blob.type }),
        obtainedOn: null,
        uploaderName: session.fullName,
      });
      setNotice(`${doc.fileName} is now the ${item.item.label.toLowerCase()}. The copy in the other slot is unchanged: send it back there or replace it.`);
    }, "Could not copy the file.", item.item.key);

  const verify = (doc: BinderDocument) =>
    run(async () => {
      await store.verifyBinderDocument(doc.id, session.fullName);
    }, "Could not verify the document.", doc.itemKey);

  const sendBack = (doc: BinderDocument) =>
    run(async () => {
      await store.returnBinderDocument(doc.id, returnNote);
      setReturningId(null);
      setReturnNote("");
    }, "Could not send the document back.", doc.itemKey);

  const viewFile = (doc: BinderDocument) =>
    run(async () => {
      // DOC-LINK-1: identity-class documents never open through a signed
      // URL (a forwardable bearer link). They are fetched as bytes
      // through the authenticated download route and opened locally.
      if (isIdentityDocumentKey(doc.itemKey)) {
        const file = await store.getBinderDocumentFile(doc.id);
        if (!file) {
          throw new Error("No viewable file is attached to this document yet.");
        }
        openBlob(file.name, file.blob);
        return;
      }
      const url = await store.getBinderDocumentFileUrl(doc.id);
      if (!url) {
        throw new Error("No viewable file is attached to this document yet.");
      }
      await openExternal(url);
    }, "Could not open the file.", doc.itemKey);

  const saveContact = () =>
    run(async () => {
      await store.saveEmergencyContact(subjectId, contactForm);
      setEditingContact(false);
    }, "Could not save the emergency contact.");

  const openContactEditor = () => {
    setContactForm({
      contactName: contact?.contactName ?? "",
      relationship: contact?.relationship ?? "",
      phone: contact?.phone ?? "",
      alternatePhone: contact?.alternatePhone ?? "",
      address: contact?.address ?? "",
    });
    setEditingContact(true);
  };

  const allDocuments = derived
    ? derived.sections.flatMap((section) => section.items.map((entry) => entry.document))
        .filter((doc): doc is BinderDocument => doc != null)
    : [];
  const itemLabels = new Map(
    (derived?.sections ?? []).flatMap((section) => section.items.map((entry) => [entry.item.key, entry.item.label] as const)),
  );

  /** T569: the secure-link line under an identity row (request, its state, send again). */
  const renderRequest = (row: DerivedBinderItem) => {
    const target = binderRequestField(row.item.key);
    if (!target || !requests.available || readOnly) return null;
    const existing = requests.requestFor(row.item.key);
    const linkHere = requests.link?.itemKey === row.item.key ? requests.link : null;
    if (!existing && row.satisfied) return null;
    return (
      <div className="binder-request">
        {existing ? (
          <DocumentRequestSummary
            row={existing}
            busy={requests.busy}
            showName={false}
            onResend={() => void requests.resend(row.item.key, existing.id)}
            onRevoke={() => void requests.revoke(row.item.key, existing.id)}
          />
        ) : (
          <p className="hub-item-sub">
            Ask {subject.fullName} for the {target.label} by private link. What they send stays in their
            encrypted candidate profile.
          </p>
        )}
        {existing?.submitted_at && (
          <p className="hub-item-sub">
            Received by private link. It is kept in the encrypted candidate profile.{" "}
            <button type="button" className="text-button" onClick={() => onJumpToTab("candidates")}>
              <Users size={15} aria-hidden="true" /> Open in Candidates
            </button>
          </p>
        )}
        {!existing && (
          <button type="button" className="hub-btn" disabled={requests.busy} onClick={() => void requests.request(row.item.key)}>
            <Link2 size={15} aria-hidden="true" /> Request by private link
          </button>
        )}
        {linkHere && (
          <ShareLinkBox
            link={linkHere.url}
            label={`${linkHere.label} for ${subject.fullName}`}
            emailTo={requests.email}
            onCopy={() => {
              void navigator.clipboard.writeText(linkHere.url).then(
                () => setNotice("Link copied."),
                () => setNotice("Select the link and copy it."),
              );
            }}
            onHide={requests.hideLink}
          />
        )}
      </div>
    );
  };

  const renderItemActions = (row: DerivedBinderItem) => {
    const item = row.item;
    const misfiled = !row.document && !row.satisfied && item.kind === "certificate"
      ? misfiledCopyFor(item, allDocuments)
      : null;
    if (walletCapableItem(item)) {
      const doc = row.document;
      return (
        <div className="binder-actions">
          {item.kind === "certificate" && canReadCerts && (
            <button className="hub-btn" onClick={() => setShowCerts(true)}>
              <Eye size={15} /> Certificates of record
            </button>
          )}
          {misfiled && canUpload && (
            <button className="hub-btn" disabled={busy} onClick={() => copyIntoSlot(row, misfiled)}>
              <ArrowRightLeft size={15} aria-hidden="true" /> Use {misfiled.fileName} here
            </button>
          )}
          {doc && (
            <button
              className="hub-btn"
              disabled={busy}
              onClick={() => viewFile(doc)}
            >
              <Eye size={15} /> View file
            </button>
          )}
          {doc?.status === "on_file" && canVerify && (
            <>
              <button
                className="hub-btn primary"
                disabled={busy}
                onClick={() => verify(doc)}
              >
                <Check size={15} /> Verify
              </button>
              <button
                className="hub-btn"
                disabled={busy}
                onClick={() => {
                  setReturningId(returningId === doc.id ? null : doc.id);
                  setReturnNote("");
                }}
              >
                <RotateCcw size={15} /> Return
              </button>
            </>
          )}
          {canUpload && (
            <>
              {item.withObtainedDate && (
                <label className="binder-obtained">
                  Obtained
                  <input
                    type="date"
                    value={obtainedDateShown(obtainedDates[item.key], doc)}
                    disabled={busy || !canEditObtainedDate(doc, canUpload, canVerify)}
                    onChange={(e) =>
                      setObtainedDates((prev) => ({
                        ...prev,
                        [item.key]: e.target.value,
                      }))
                    }
                    onBlur={() => {
                      if (doc) saveObtainedDate(doc, item.key);
                    }}
                  />
                </label>
              )}
              <label className="hub-btn binder-upload">
                <Upload size={15} /> {doc ? "Replace" : item.kind === "certificate" ? "Upload a copy" : "Upload"}
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg"
                  hidden
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void upload(row, file);
                  }}
                />
              </label>
            </>
          )}
        </div>
      );
    }
    if (item.kind === "certificate" && canReadCerts) {
      return (
        <div className="binder-actions">
          <button className="hub-btn" onClick={() => setShowCerts(true)}>
            <Eye size={15} /> Certificates of record
          </button>
        </div>
      );
    }
    if (item.kind === "acknowledgment" && !row.satisfied && isSelf && !readOnly) {
      // Wave 7I: offer the sign path only when it resolves to a real,
      // readable document. For a missing or content-less document the
      // row's note already says plainly that the agency hasn't added
      // it — a button here would be a dead sign link.
      if (row.documentState === "missing" || row.documentState === "unreadable") {
        return null;
      }
      return (
        <div className="binder-actions">
          <button className="hub-btn" onClick={() => onJumpToTab("documents")}>
            Open Documents to sign
          </button>
        </div>
      );
    }
    if (item.kind === "records" && onOpenPerformance) {
      return (
        <div className="binder-actions">
          <button
            className="hub-btn"
            onClick={() => onOpenPerformance(subjectId)}
          >
            <Eye size={15} /> Open Performance
          </button>
        </div>
      );
    }
    if (item.kind === "profile" && !readOnly && (isSelf || canVerify || canViewTeam)) {
      return (
        <div className="binder-actions">
          <button className="hub-btn" onClick={openContactEditor}>
            <Pencil size={15} /> {contact ? "Edit contact" : "Add contact"}
          </button>
        </div>
      );
    }
    return null;
  };

  return (
    <section className="hub-card" aria-label="New hire binder">
      <div className="hub-row">
        <div>
          <h2>New Hire Binder</h2>
          <p className="hub-sub">
            {isSelf
              ? "Your new hire file — everything HR needs, in one place."
              : `${subject.fullName}'s new hire file.`}{" "}
            Certificates, training, and policy signatures update from their
            own records; wallet documents are verified by HR.
          </p>
        </div>
        {canViewTeam && (
          <label className="binder-subject">
            Staff member
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              {staffList.map((s) => (
                <option key={s.userId} value={s.userId}>
                  {hubStaffLabel(s, staffList)}
                  {s.userId === session.userId ? " (you)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {(error || asks.error || requests.error) && (
        <div className="hub-error" role="alert">
          {error || asks.error || requests.error}
        </div>
      )}
      {notice && (
        <p className="binder-awaiting" role="status">
          {notice}
        </p>
      )}

      {loading ? (
        <p>Loading binder…</p>
      ) : !derived || !binder ? (
        // T745: the read failed (the alert above says why).
        <button type="button" className="hub-btn" onClick={() => setReloadKey((n) => n + 1)}>
          Try again
        </button>
      ) : (
        <>
          <div className="binder-head">
            <BinderDonut
              segments={binderDonutSegments(binderStatusCounts(derived))}
              total={derived.totalItems}
              percent={derived.percentComplete}
              variant="mini"
              label={`${subject.fullName}'s binder`}
            />
            <div className="binder-percent">
              <strong>{derived.percentComplete}%</strong>
              <span>
                complete — {derived.satisfiedItems} of {derived.totalItems}{" "}
                items
              </span>
            </div>
            {derived.awaitingVerification > 0 && (
              <p className="binder-awaiting">
                {derived.awaitingVerification} document
                {derived.awaitingVerification === 1 ? "" : "s"} awaiting HR
                verification
              </p>
            )}
            {derived.optionalItems > 0 && (
              <p className="binder-awaiting">
                Plus {derived.optionalItems} optional item
                {derived.optionalItems === 1 ? "" : "s"} — tracked, not
                counted above
              </p>
            )}
            {readOnly && <p className="binder-awaiting">Read-only — auditor view</p>}
          </div>
          <div className="print-download-row">
            <PrintDownloadButtons
              key={subjectId}
              what={`${subject.fullName}'s binder`}
              className="hub-btn"
              load={() => binderFile(
                { agencyName: session.agencyName, logoUrl: workspace?.branding?.logoUrl },
                { staffName: subject.fullName, roleKey: subject.roleKey, derived },
              )}
            />
          </div>

          {derived.sections.map(({ section, items, satisfied, total, optional, informational }) => (
            <div className="binder-section" key={section.key}>
              <h3>
                {section.title}
                <span className="binder-section-count">
                  {informational > 0
                    ? "File records — not counted in completeness"
                    : total === 0 && optional > 0
                      ? "Optional — tracked, not counted in completeness"
                      : `${satisfied} of ${total} complete${
                        optional > 0 ? ` · ${optional} optional` : ""
                      }`}
                </span>
              </h3>
              <ul className="hub-list">
                {items.map((row) => (
                  <li className="hub-list-item" key={row.item.key}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">
                        {row.item.label}
                        {!row.required && row.item.kind !== "records" && (
                          <span className="binder-optional-tag">Optional</span>
                        )}
                      </span>
                      <span className="hub-item-sub">{row.note}</span>
                      {!row.document && !row.satisfied && row.item.kind === "certificate" && (() => {
                        const misfiled = misfiledCopyFor(row.item, allDocuments);
                        return misfiled ? (
                          <span className="hub-item-sub binder-misfiled" role="note">
                            {misfiled.fileName} is filed under {itemLabels.get(misfiled.itemKey) ?? "another item"}. If it
                            is the {row.item.label.toLowerCase()}, use it here.
                          </span>
                        ) : null;
                      })()}
                      {askMode && (
                        <BinderAsk row={row} asks={asks} mode={askMode} staffName={subject.fullName} />
                      )}
                      {renderRequest(row)}
                      {row.document && (
                        <span className="hub-item-sub">
                          {row.document.fileName} · uploaded by{" "}
                          {row.document.uploadedByName}
                        </span>
                      )}
                      {row.document && returningId === row.document.id && (
                        <span className="binder-return-form">
                          <input
                            value={returnNote}
                            onChange={(e) => setReturnNote(e.target.value)}
                            placeholder="What needs fixing?"
                            aria-label="Return note"
                          />
                          <button
                            className="hub-btn primary"
                            disabled={busy || !returnNote.trim()}
                            onClick={() => row.document && sendBack(row.document)}
                          >
                            Send back
                          </button>
                        </span>
                      )}
                      <BinderRowError error={rowError} itemKey={row.item.key} />
                    </div>
                    <span className={STATUS_BADGE[row.status]}>
                      {BINDER_STATUS_LABELS[row.status]}
                    </span>
                    {renderItemActions(row)}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {editingContact && (
            <div className="hub-inline-form">
              <h3>Emergency contact</h3>
              <div className="hub-form">
                <label>
                  Contact name
                  <input
                    value={contactForm.contactName}
                    onChange={(e) =>
                      setContactForm((f) => ({ ...f, contactName: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Relationship
                  <input
                    value={contactForm.relationship}
                    onChange={(e) =>
                      setContactForm((f) => ({ ...f, relationship: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Phone
                  <input
                    value={contactForm.phone}
                    onChange={(e) =>
                      setContactForm((f) => ({ ...f, phone: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Alternate phone (optional)
                  <input
                    value={contactForm.alternatePhone ?? ""}
                    onChange={(e) =>
                      setContactForm((f) => ({
                        ...f,
                        alternatePhone: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  Address (optional)
                  <input
                    value={contactForm.address ?? ""}
                    autoComplete="off"
                    onChange={(e) =>
                      setContactForm((f) => ({ ...f, address: e.target.value }))
                    }
                  />
                </label>
              </div>
              <div className="hub-form-actions">
                <button className="hub-btn primary" disabled={busy} onClick={saveContact}>
                  <Check size={16} /> Save contact
                </button>
                <button className="hub-btn" onClick={() => setEditingContact(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {showCerts && (
        <StaffCertificatesModal
          staffName={subject.fullName}
          userId={subjectId}
          onClose={() => setShowCerts(false)}
        />
      )}
    </section>
  );
}
