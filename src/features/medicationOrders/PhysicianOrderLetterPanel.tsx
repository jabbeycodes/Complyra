/**
 * PhysicianOrderLetterPanel — prepare, print and close the annual physician
 * order letter from the physician-orders renewal card (Intake Phase 3).
 *
 *   Prepare letter -> (edit) -> Print for signature -> Upload signed copy
 *
 * The letter starts from the Individual's standing orders and the agency's
 * most recent letter wording; managers can change anything and add lines
 * that are not on file. The signed scan is filed as evidence on the
 * renewal, then the letter is closed: every printed line joins the order
 * list with its signed date and the annual due date moves, all in one save.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FileSignature, Plus, Printer, Trash2, Upload } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { can } from "../../data/status";
import { canUploadRenewal, validateRenewalUpload } from "../../data/planStack";
import { centralTodayIso } from "../../data/menuRecords";
import { openPrintable, runPrintable } from "../../data/openFile";
import { formatDate } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import {
  PHYSICIAN_ORDER_CATEGORIES,
  PHYSICIAN_ORDER_CATEGORY_LABELS,
  type PhysicianOrderCategory,
  type PhysicianOrderLine,
} from "../../data/documents";
import {
  currentRequest,
  defaultLetterText,
  emptyPhysician,
  itemsFromOrders,
  ORDER_REQUEST_STATUS_LABELS,
  pickPhysicianContact,
  type LetterItem,
  type LetterPhysician,
  type LetterText,
  type PhysicianOrderRequest,
} from "../../data/physicianOrderLetter";
import OrderForm, { useReturnFocus } from "./OrderForm";
import { buildPhysicianOrderPdf, physicianOrderFileName } from "../../pdf/physicianOrderPdf";

interface Draft {
  requestId: string | null;
  physician: LetterPhysician;
  letter: LetterText;
  items: LetterItem[];
}

const draftOf = (request: PhysicianOrderRequest): Draft => ({
  requestId: request.id,
  physician: { ...request.physician },
  letter: { ...request.letter },
  items: request.items.map((item) => ({ ...item })),
});

export default function PhysicianOrderLetterPanel({
  individualId,
  renewalId,
  orders,
  onSigned,
}: {
  individualId: string;
  renewalId: string;
  orders: PhysicianOrderLine[];
  onSigned: () => Promise<void>;
}) {
  const { api, session, workspace, refresh } = useData();
  const person = workspace?.individuals.find((p) => p.id === individualId) ?? null;
  const canWrite = !!session && can(session, "documents.review");
  const canFileScan = !!session && canUploadRenewal(session.roleKey);
  const [requests, setRequests] = useState<PhysicianOrderRequest[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The letter as it opened or was last saved, so Escape knows what is unsaved.
  const [savedDraft, setSavedDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signedOn, setSignedOn] = useState(centralTodayIso());
  const [signedBy, setSignedBy] = useState("");
  const [scan, setScan] = useState<File | null>(null);
  // The scan already filed for this letter, so trying again after a failed
  // close does not file it twice. A new scan, date or printing files again.
  const filed = useRef<{ scan: File; key: string } | null>(null);

  const openButtonId = useId();
  const returnFocus = useReturnFocus(busy);

  function openEditor(next: Draft) {
    setDraft(next);
    setSavedDraft(next);
  }

  function closeEditor() {
    returnFocus(openButtonId);
    setDraft(null);
  }

  const reads = useNewestRead();
  const editor = useRef({ draft, savedDraft });
  editor.current = { draft, savedDraft };
  /** `quiet`: another tab saved. A letter open here follows it until someone types. */
  const load = useCallback(async (quiet = false) => {
    const newest = reads.start();
    try {
      const rows = await api.listPhysicianOrderRequests(individualId);
      if (!newest()) return;
      setRequests(rows);
      const { draft: shown, savedDraft: opened } = editor.current;
      const saved = quiet && shown ? rows.find((row) => row.id === shown.requestId) : undefined;
      if (saved && JSON.stringify(shown) === JSON.stringify(opened)) openEditor(draftOf(saved));
    } catch (err) {
      if (quiet || !newest()) return;
      setError((err as Error).message || "Could not load letters.");
    }
  }, [api, individualId, reads]);

  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads]);
  useOnSavedElsewhere((kind) => {
    if (kind === "orderLetters") void load(true);
  });

  const current = useMemo(() => currentRequest(requests ?? []), [requests]);
  const open = current && (current.status === "draft" || current.status === "awaiting_signature") ? current : null;

  async function run<T>(work: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError("");
    try {
      return await work();
    } catch (err) {
      setError((err as Error).message || "Something went wrong.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function startNew() {
    const previous = await api.latestPhysicianOrderLetterText().catch(() => null);
    const contact = pickPhysicianContact(person?.profile?.providerContacts ?? []);
    const sender = {
      name: session?.fullName ?? "",
      title: session?.jobTitle ?? "",
      agencyName: session?.agencyName ?? "",
    };
    openEditor({
      requestId: null,
      physician: contact
        ? { ...emptyPhysician(), name: contact.name, address: contact.address, phone: contact.phone }
        : emptyPhysician(),
      // Keep the agency's own wording and contact lines; the sender is
      // whoever prepares this letter.
      letter: previous
        ? { ...previous, senderName: sender.name, senderTitle: sender.title }
        : defaultLetterText(sender),
      items: itemsFromOrders(orders),
    });
  }

  function editOpen() {
    if (!open) return;
    openEditor(draftOf(open));
  }

  async function save(): Promise<PhysicianOrderRequest | undefined> {
    if (!draft) return undefined;
    const saved = await run(() =>
      api.savePhysicianOrderRequest({ ...draft, individualId }),
    );
    if (saved) {
      openEditor({ ...draft, requestId: saved.id });
      await load();
    }
    return saved;
  }

  function pdfFor(request: Pick<PhysicianOrderRequest, "physician" | "letter" | "items"> & { id?: string }) {
    const today = centralTodayIso();
    return buildPhysicianOrderPdf({
      agencyName: session?.agencyName ?? "",
      logoDataUrl: workspace?.branding.logoUrl ?? null,
      individualName: person?.profile?.legalName?.trim() || person?.name || "",
      dateOfBirth: person?.dateOfBirth ?? null,
      dmhId: person?.profile?.dmhId ?? null,
      letterDate: today,
      physician: request.physician,
      letter: request.letter,
      items: request.items,
      requestId: request.id ?? null,
      generatedAt: new Date().toISOString(),
    });
  }

  async function printForSignature() {
    setError("");
    const letter = await runPrintable("print", async () => {
      const saved = draft ? await save() : open;
      return saved ? {
        name: physicianOrderFileName(person?.name ?? "individual", centralTodayIso()),
        blob: pdfFor(saved).output("blob") as Blob,
        saved,
      } : null;
    }).catch((err) => {
      setError((err as Error).message || "The letter could not be printed.");
      return null;
    });
    // Not printed: the letter must not be recorded as printed.
    if (!letter) return;
    const { saved } = letter.file;
    const printed = await run(() => api.markPhysicianOrderRequestPrinted(saved.id));
    if (printed) {
      closeEditor();
      await load();
    }
  }

  async function downloadCopy(request: PhysicianOrderRequest) {
    const doc = pdfFor(request);
    await openPrintable(
      physicianOrderFileName(person?.name ?? "individual", centralTodayIso()),
      doc.output("blob") as Blob,
      "download",
    );
  }

  async function voidOpen() {
    if (!open) return;
    const ok = await confirmDialog({
      title: "Void this letter?",
      body: "The letter is kept in the record as voided. You can start a new one.",
    });
    if (!ok) return;
    const done = await run(() => api.voidPhysicianOrderRequest(open.id));
    if (done) {
      setDraft(null);
      await load();
    }
  }

  async function recordSigned() {
    if (!open) return;
    if (!scan) {
      setError("Choose the signed copy to upload.");
      return;
    }
    const key = `${open.id} ${open.printedAt} ${signedOn}`;
    const done = await run(async () => {
      // Checked before anything is stored.
      validateRenewalUpload({ mode: "renewal", uploadedOn: signedOn }, centralTodayIso());
      // 1. File the scan. As evidence, it leaves the due date alone.
      if (filed.current?.scan !== scan || filed.current.key !== key) {
        await api.uploadRenewalEvidence({
          renewalId,
          evidenceKind: "physician_orders",
          documentTitle: `Signed physician orders ${signedOn}`,
          file: scan,
          mode: "evidence",
        });
        filed.current = { scan, key };
      }
      // 2. Close the letter; its lines join the order list as signed and
      //    the renewal moves to a year after the signing date.
      try {
        return await api.recordPhysicianOrderSigned(open.id, signedOn, signedBy.trim() || undefined);
      } catch (err) {
        throw new Error(
          `The signed copy is filed, but the letter could not be confirmed as closed. ${(err as Error).message} If it is still open here, choose Upload signed copy to try again.`,
        );
      }
    });
    if (done) {
      setScan(null);
      await load();
      await onSigned();
      await refresh();
    } else {
      // Someone may have closed or reprinted it meanwhile.
      await load();
    }
  }

  if (requests === null && !error) return null;

  return (
    <div className="physician-order-letter">
      <h4 className="section-label">Renewal letter</h4>

      {!open && !draft && (
        <>
          {current?.status === "signed" && (
            <p className="stack-help">
              Last letter signed {current.signedOn ? formatDate(current.signedOn) : ""}
              {current.signedByPhysician ? ` by ${current.signedByPhysician}` : ""}.
            </p>
          )}
          {canWrite ? (
            <button id={openButtonId} type="button" className="button small" disabled={busy} onClick={() => void startNew()}>
              <FileSignature size={14} /> Prepare renewal letter
            </button>
          ) : (
            <p className="stack-help">A program manager prepares the renewal letter.</p>
          )}
        </>
      )}

      {open && !draft && (
        <div className="letter-status">
          <p>
            <strong>{ORDER_REQUEST_STATUS_LABELS[open.status]}</strong>
            {open.printedAt ? ` · Printed ${formatDate(open.printedAt)}` : ""}
            {` · ${open.items.length} order${open.items.length === 1 ? "" : "s"}`}
            {open.physician.name ? ` · ${open.physician.name}` : ""}
          </p>
          <div className="chart-actions">
            {canWrite && (
              <button id={openButtonId} type="button" className="button small" disabled={busy} onClick={editOpen}>
                Edit letter
              </button>
            )}
            {canWrite && (
              <button type="button" className="button small primary" disabled={busy} onClick={() => void printForSignature()}>
                <Printer size={14} /> {open.status === "draft" ? "Print for signature" : "Reprint"}
              </button>
            )}
            <button type="button" className="button small" disabled={busy} onClick={() => void downloadCopy(open)}>
              Download PDF
            </button>
            {canWrite && (
              <button type="button" className="button small" disabled={busy} onClick={() => void voidOpen()}>
                <Trash2 size={14} /> Void
              </button>
            )}
          </div>

          {open.status === "awaiting_signature" && canWrite && canFileScan && (
            <div className="order-form doc-form letter-signed-form">
              <p className="stack-help">
                When the signed letter comes back, upload it here. The renewal moves to a
                year after the signing date and every order on the letter is marked signed.
              </p>
              <label>
                Date the physician signed
                <input type="date" value={signedOn} max={centralTodayIso()} onChange={(e) => setSignedOn(e.target.value)} />
              </label>
              <label>
                Physician name (as signed)
                <input value={signedBy} placeholder={open.physician.name} onChange={(e) => setSignedBy(e.target.value)} />
              </label>
              <label>
                Signed copy
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  aria-label="Signed physician order letter"
                  onChange={(e) => setScan(e.target.files?.[0] ?? null)}
                />
              </label>
              <button type="button" className="button small primary" disabled={busy || !scan} onClick={() => void recordSigned()}>
                <Upload size={14} /> Upload signed copy
              </button>
            </div>
          )}
          {open.status === "awaiting_signature" && canWrite && !canFileScan && (
            <p className="stack-help">An RN, PM or house manager uploads the signed copy.</p>
          )}
        </div>
      )}

      {draft && (
        <LetterEditor
          draft={draft}
          setDraft={setDraft}
          orders={orders}
          contacts={person?.profile?.providerContacts ?? []}
          busy={busy}
          unsaved={JSON.stringify(draft) !== JSON.stringify(savedDraft)}
          onSave={() => void save().then((saved) => saved && closeEditor())}
          onPrint={() => void printForSignature()}
          onPreview={() =>
            void openPrintable(
              physicianOrderFileName(person?.name ?? "individual", centralTodayIso()),
              pdfFor({ ...draft, id: draft.requestId ?? undefined }).output("blob") as Blob,
              "download",
            )
          }
          onCancel={closeEditor}
        />
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function LetterEditor({
  draft,
  setDraft,
  orders,
  contacts,
  busy,
  unsaved,
  onSave,
  onPrint,
  onPreview,
  onCancel,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  orders: PhysicianOrderLine[];
  contacts: { id: string; name: string; role: string; phone: string; address: string }[];
  busy: boolean;
  unsaved: boolean;
  onSave: () => void;
  onPrint: () => void;
  onPreview: () => void;
  onCancel: () => void;
}) {
  const setPhysician = (patch: Partial<LetterPhysician>) =>
    setDraft({ ...draft, physician: { ...draft.physician, ...patch } });
  const setLetter = (patch: Partial<LetterText>) =>
    setDraft({ ...draft, letter: { ...draft.letter, ...patch } });
  const setItem = (index: number, patch: Partial<LetterItem>) =>
    setDraft({
      ...draft,
      items: draft.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    });

  return (
    <OrderForm
      as="div"
      className="doc-form letter-editor"
      label="Renewal letter"
      busy={busy}
      unsaved={unsaved}
      onClose={onCancel}
    >
      <fieldset>
        <legend>Physician</legend>
        {contacts.length > 0 && (
          <label>
            Fill from provider contacts
            <select
              value=""
              onChange={(e) => {
                const c = contacts.find((row) => row.id === e.target.value);
                if (c) setPhysician({ name: c.name, address: c.address, phone: c.phone });
              }}
            >
              <option value="">Choose a contact…</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.role ? ` — ${c.role}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Name
          <input value={draft.physician.name} placeholder="Jordan Lee, MD" onChange={(e) => setPhysician({ name: e.target.value })} />
        </label>
        <label>
          Practice
          <input value={draft.physician.practice} onChange={(e) => setPhysician({ practice: e.target.value })} />
        </label>
        <label>
          Address
          <textarea rows={2} value={draft.physician.address} onChange={(e) => setPhysician({ address: e.target.value })} />
        </label>
        <div className="letter-row-2">
          <label>
            Phone
            <input value={draft.physician.phone} onChange={(e) => setPhysician({ phone: e.target.value })} />
          </label>
          <label>
            Fax
            <input value={draft.physician.fax} onChange={(e) => setPhysician({ fax: e.target.value })} />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Orders on the letter</legend>
        <p className="stack-help">
          Starts from the orders on file. Edit wording, remove lines, or add orders that are not
          on file yet; added lines join the order list once the signed copy is uploaded.
        </p>
        {draft.items.map((item, index) => (
          <div key={index} className="letter-item-row">
            <select
              className="letter-item-cat"
              aria-label={`Type for order ${index + 1}`}
              value={item.category}
              onChange={(e) => setItem(index, { category: e.target.value as PhysicianOrderCategory })}
            >
              {PHYSICIAN_ORDER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PHYSICIAN_ORDER_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <input
              className="letter-item-desc"
              aria-label={`Order ${index + 1}`}
              value={item.description}
              placeholder="Order"
              onChange={(e) => setItem(index, { description: e.target.value })}
            />
            <input
              className="letter-item-qty"
              aria-label={`Quantity for order ${index + 1}`}
              value={item.quantity ?? ""}
              placeholder="Qty"
              onChange={(e) => setItem(index, { quantity: e.target.value })}
            />
            <input
              className="letter-item-freq"
              aria-label={`How often for order ${index + 1}`}
              value={item.frequency ?? ""}
              placeholder="How often"
              onChange={(e) => setItem(index, { frequency: e.target.value })}
            />
            <button
              type="button"
              className="button small letter-item-remove"
              aria-label={`Remove order ${index + 1}`}
              onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <div className="chart-actions">
          <button
            type="button"
            className="button small"
            onClick={() =>
              setDraft({ ...draft, items: [...draft.items, { category: "supply", description: "" }] })
            }
          >
            <Plus size={14} /> Add a line
          </button>
          {orders.some((o) => o.status === "active") && (
            <button type="button" className="button small" onClick={() => setDraft({ ...draft, items: itemsFromOrders(orders) })}>
              Reset to orders on file
            </button>
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend>Wording</legend>
        <label>
          Opening
          <textarea rows={3} value={draft.letter.intro} onChange={(e) => setLetter({ intro: e.target.value })} />
        </label>
        <label>
          Closing
          <textarea rows={2} value={draft.letter.closing} onChange={(e) => setLetter({ closing: e.target.value })} />
        </label>
        <p className="stack-help">{"{individual}"} and {"{physician}"} are filled in when printed.</p>
        <label className="letter-check">
          <input
            type="checkbox"
            checked={draft.letter.approvalBoxes}
            onChange={(e) => setLetter({ approvalBoxes: e.target.checked })}
          />
          Print Approved / Not approved boxes beside each order
        </label>
      </fieldset>

      <fieldset>
        <legend>Signed by</legend>
        <div className="letter-row-2">
          <label>
            Name
            <input value={draft.letter.senderName} onChange={(e) => setLetter({ senderName: e.target.value })} />
          </label>
          <label>
            Title
            <input value={draft.letter.senderTitle} onChange={(e) => setLetter({ senderTitle: e.target.value })} />
          </label>
        </div>
        <label>
          Contact lines (agency, address, office, fax)
          <textarea rows={4} value={draft.letter.senderContact} onChange={(e) => setLetter({ senderContact: e.target.value })} />
        </label>
      </fieldset>

      <div className="chart-actions">
        <button type="button" className="button small primary" disabled={busy} onClick={onPrint}>
          <Printer size={14} /> Save and print for signature
        </button>
        <button type="button" className="button small" disabled={busy} onClick={onSave}>
          Save draft
        </button>
        <button type="button" className="button small" disabled={busy} onClick={onPreview}>
          Preview PDF
        </button>
        <button type="button" className="button small" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </OrderForm>
  );
}
