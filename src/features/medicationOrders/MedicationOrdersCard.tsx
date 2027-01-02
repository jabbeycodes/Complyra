/**
 * MedicationOrdersCard — the prescriber-order surface on the Individual chart.
 *
 * Shows every medication order for one Individual (draft → active →
 * discontinued), lets a nurse / Program Manager draft, edit, activate, and
 * discontinue orders, and is the source of truth the MAR medication list is
 * fed from: activating an order projects it onto the MAR; discontinuing one
 * takes it back off. Draft orders are editable; active and discontinued orders
 * are frozen (discontinue + reorder to change an active one). "Individuals"
 * wording only.
 *
 * T94 (safety-critical): every order is checked against the chart's ACTIVE
 * allergies. Entry shows an unmissable warning (icon + words) naming the drug
 * and the allergy and needs an explicit acknowledgment before the draft is
 * saved; activation of a matching order needs a recorded override reason
 * (the API and the database both refuse it otherwise). Any draft can be
 * discarded after a confirmation step — it stays as logged history and never
 * reaches the MAR.
 *
 * D61 (founder rule): only an RN adds, edits, activates, discards or
 * discontinues an order (the database refuses every other seat too), and an
 * order cannot activate until its prescription (script) is uploaded. The
 * script can be attached when the draft is written, later from the order,
 * or right in the activation step; each order shows its script with View /
 * Print.
 */
import { useEffect, useState } from "react";
import { FileWarning, Pill, PlusCircle, ShieldAlert, Trash2, Upload } from "lucide-react";
import { Badge, Empty, formatDateLong } from "../../components";
import { useData } from "../../data/DataProvider";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import {
  canManageMedicationOrders,
  canViewMedicationOrders,
} from "../../data/permissions";
import {
  ACTIVE_WITHOUT_SCRIPT_TEXT,
  assertPrescriptionUpload,
  missingScriptMessage,
  orderActiveWithoutScript,
  orderExpiry,
} from "../../data/medicationOrders";
import { NEW_MED_ORDER_ID } from "../sectionLinks";
import MedicationScriptLink from "./MedicationScriptLink";
import OrderForm, { useReturnFocus } from "./OrderForm";
import {
  findAllergyConflicts,
  isAllergyConflictError,
  medicationAllergyAlert,
  mustNotGive,
  orderAllergyReview,
  type AllergyConflict,
} from "../../data/medicationAllergy";
import { MedAllergyFlag } from "../medAllergy";
import type { Allergy } from "../../data/planStack";
import type {
  CreateMedicationOrderInput,
  MedicationOrder,
  MedicationOrderExpiry,
} from "../../data/types";

const STATUS_LABEL: Record<MedicationOrder["status"], string> = {
  draft: "Draft",
  active: "Active",
  discontinued: "Discontinued",
  discarded: "Discarded draft",
};

const STATUS_BADGE: Record<MedicationOrder["status"], string> = {
  draft: "Pending review",
  active: "Current",
  discontinued: "Off",
  discarded: "Off",
};

/**
 * The allergy warning block: shield icon + a plain-language heading + one
 * sentence per matched allergy. Icon and words always travel together —
 * never colour alone.
 */
function AllergyWarning({
  conflicts,
  lead,
}: {
  conflicts: readonly AllergyConflict[];
  lead: string;
}) {
  if (conflicts.length === 0) return null;
  return (
    <div className="med-allergy-alert" role="alert">
      <ShieldAlert size={20} aria-hidden="true" />
      <div>
        <p className="med-allergy-alert-title">Allergy warning</p>
        <ul>
          {conflicts.map((conflict) => (
            <li key={`${conflict.allergen}-${conflict.basis}`}>{conflict.message}</li>
          ))}
        </ul>
        <p>{lead}</p>
      </div>
    </div>
  );
}

const EXPIRY_LABEL: Record<Exclude<MedicationOrderExpiry, "ok">, string> = {
  expiring: "Review due soon",
  expired: "Past review date",
};

interface DraftForm {
  medicationName: string;
  dose: string;
  route: string;
  schedule: string;
  scheduleTimes: string;
  isPrn: boolean;
  startDate: string;
  endReviewDate: string;
  prescriberName: string;
  reason: string;
}

const EMPTY_FORM: DraftForm = {
  medicationName: "",
  dose: "",
  route: "By mouth",
  schedule: "",
  scheduleTimes: "",
  isPrn: false,
  startDate: "",
  endReviewDate: "",
  prescriberName: "",
  reason: "",
};

function formToInput(
  individualId: string,
  form: DraftForm,
): CreateMedicationOrderInput {
  return {
    individualId,
    medicationName: form.medicationName,
    dose: form.dose,
    route: form.route,
    schedule: form.schedule,
    scheduleTimes: form.scheduleTimes
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    isPrn: form.isPrn,
    startDate: form.startDate || undefined,
    endReviewDate: form.endReviewDate || null,
    prescriberName: form.prescriberName,
    reason: form.reason,
  };
}

/** Ids focus returns to when one of an order's forms closes. */
const orderFocusId = (orderId: string, part: string) => `med-order-${orderId}-${part}`;
const NEW_ORDER_ID = "med-order-new";

export default function MedicationOrdersCard({
  individualId,
  allergies = [],
  startNew = false,
}: {
  individualId: string;
  /** The chart's allergy list (IndividualProfile.allergies) for live warnings. */
  allergies?: readonly Allergy[];
  /** Opened to write an order: the form is already open, for a seat that may use it. */
  startNew?: boolean;
}) {
  const { api, session, refresh } = useData();
  const [orders, setOrders] = useState<MedicationOrder[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(startNew);
  useEffect(() => {
    if (startNew) setShowForm(true);
  }, [startNew]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<DraftForm>(EMPTY_FORM);
  // The form as it opened, so Escape can tell whether anything was typed.
  const [openedForm, setOpenedForm] = useState<DraftForm>(EMPTY_FORM);
  const [discontinueId, setDiscontinueId] = useState<string | null>(null);
  const [activateId, setActivateId] = useState<string | null>(null);
  const [initialCount, setInitialCount] = useState("");
  const [discontinueReason, setDiscontinueReason] = useState("");
  // T94: entry acknowledgment, activation override, and draft discard.
  const [entryAck, setEntryAck] = useState(false);
  const [serverEntryConflicts, setServerEntryConflicts] = useState<AllergyConflict[]>([]);
  const [overrideReason, setOverrideReason] = useState("");
  const [serverActivationConflicts, setServerActivationConflicts] = useState<
    AllergyConflict[]
  >([]);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const [discardReason, setDiscardReason] = useState("");
  // D61: the prescription (script) chosen on the new-order form, on an
  // order's "Upload script" step, or in the activation step.
  const [formScript, setFormScript] = useState<File | null>(null);
  const [scriptOrderId, setScriptOrderId] = useState<string | null>(null);
  const [orderScript, setOrderScript] = useState<File | null>(null);
  const [activationScript, setActivationScript] = useState<File | null>(null);

  const returnFocus = useReturnFocus(busy);

  async function reload() {
    setOrders(await api.listMedicationOrders(individualId));
  }
  useOnSavedElsewhere((kind) => {
    if (kind === "workspace") void reload().catch(() => {});
  });

  useEffect(() => {
    let live = true;
    setOrders(null);
    setError("");
    api
      .listMedicationOrders(individualId)
      .then((rows) => live && setOrders(rows))
      .catch((err) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
  }, [api, individualId]);

  if (!session || !canViewMedicationOrders(session.roleKey)) return null;
  const canManage = canManageMedicationOrders(session.roleKey);

  function resetEntryWarning() {
    setEntryAck(false);
    setServerEntryConflicts([]);
  }

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setOpenedForm(EMPTY_FORM);
    setFormScript(null);
    resetEntryWarning();
    setShowForm(true);
  }

  function closeForm() {
    returnFocus(editingId ? orderFocusId(editingId, "edit") : NEW_ORDER_ID, NEW_ORDER_ID);
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormScript(null);
    resetEntryWarning();
  }

  function closeScript(order: MedicationOrder) {
    returnFocus(orderFocusId(order.id, "script"), orderFocusId(order.id, "name"));
    setScriptOrderId(null);
    setOrderScript(null);
  }

  function closeActivate(order: MedicationOrder) {
    returnFocus(orderFocusId(order.id, "activate"), orderFocusId(order.id, "name"));
    setActivateId(null);
  }

  function closeDiscard(order: MedicationOrder) {
    returnFocus(orderFocusId(order.id, "discard"), orderFocusId(order.id, "name"));
    setDiscardId(null);
    setDiscardReason("");
  }

  function closeDiscontinue(order: MedicationOrder) {
    returnFocus(orderFocusId(order.id, "discontinue"), orderFocusId(order.id, "name"));
    setDiscontinueId(null);
    setDiscontinueReason("");
  }

  function openEdit(order: MedicationOrder) {
    setEditingId(order.id);
    const current: DraftForm = {
      medicationName: order.medicationName,
      dose: order.dose,
      route: order.route,
      schedule: order.schedule,
      scheduleTimes: order.scheduleTimes.join(", "),
      isPrn: order.isPrn,
      startDate: order.startDate.slice(0, 10),
      endReviewDate: order.endReviewDate ? order.endReviewDate.slice(0, 10) : "",
      prescriberName: order.prescriberName,
      reason: order.reason,
    };
    setForm(current);
    setOpenedForm(current);
    resetEntryWarning();
    setShowForm(true);
  }

  async function run(
    action: () => Promise<unknown>,
    onAllergyConflict?: (conflicts: AllergyConflict[]) => void,
  ) {
    setError("");
    setBusy(true);
    try {
      await action();
      await reload();
      // MAR medication list is fed from active orders — refresh the workspace
      // so the chart's medication board reflects activation / discontinuation.
      await refresh();
    } catch (err) {
      // The API re-reads the chart's allergies; if it found a match this
      // screen had not shown yet, surface it as the warning block, not a
      // bare error line.
      if (isAllergyConflictError(err) && onAllergyConflict) {
        onAllergyConflict(err.conflicts);
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  const liveEntryConflicts = findAllergyConflicts(form.medicationName, allergies);
  const entryConflicts =
    liveEntryConflicts.length > 0 ? liveEntryConflicts : serverEntryConflicts;

  /** D61: check a chosen script file in the browser before any upload. */
  function pickScript(file: File | null, set: (file: File | null) => void) {
    setError("");
    if (!file) return set(null);
    try {
      assertPrescriptionUpload(file);
      set(file);
    } catch (err) {
      set(null);
      setError((err as Error).message);
    }
  }

  async function saveScript(order: MedicationOrder) {
    if (!orderScript) return;
    await run(async () => {
      await api.attachMedicationOrderScript(order.id, orderScript);
      closeScript(order);
    });
  }

  async function submitForm() {
    const input = {
      ...formToInput(individualId, form),
      allergyWarningAcknowledged: entryConflicts.length > 0 && entryAck,
      prescriptionFile: editingId ? null : formScript,
    };
    await run(
      async () => {
        if (editingId) {
          await api.updateMedicationOrder(editingId, input);
        } else {
          await api.createMedicationOrder(input);
        }
        closeForm();
      },
      (conflicts) => {
        setServerEntryConflicts(conflicts);
        setEntryAck(false);
      },
    );
  }

  async function discard(order: MedicationOrder) {
    await run(async () => {
      await api.discardMedicationOrder(order.id, discardReason);
      closeDiscard(order);
    });
  }

  async function discontinue(order: MedicationOrder) {
    await run(async () => {
      await api.discontinueMedicationOrder(order.id, discontinueReason);
      closeDiscontinue(order);
    });
  }

  return (
    <section className="chart-widget" id={NEW_MED_ORDER_ID} aria-labelledby="med-orders-heading">
      <div className="chart-widget-head">
        <h2 id="med-orders-heading">
          <Pill size={16} aria-hidden="true" /> Medication orders
        </h2>
        {canManage && !showForm && (
          <button id={NEW_ORDER_ID} className="button" onClick={openCreate}>
            <PlusCircle size={16} /> New order
          </button>
        )}
      </div>
      <p className="stack-help">
        Prescriber orders drive the medication administration record. Activating
        an order adds it to the MAR; discontinuing one takes it off. Only an RN
        adds or changes orders, and an order needs its prescription (script)
        uploaded before it can be activated.
      </p>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {canManage && showForm && (
        <OrderForm
          key={editingId ?? "new"}
          className="renewal-upload"
          label={editingId ? `Edit the draft order for ${openedForm.medicationName}` : "New medication order"}
          busy={busy}
          unsaved={formScript !== null || JSON.stringify(form) !== JSON.stringify(openedForm)}
          onSubmit={() => void submitForm()}
          onClose={closeForm}
        >
          <label>
            Medication name (required)
            <input
              value={form.medicationName}
              onChange={(e) => {
                setForm({ ...form, medicationName: e.target.value });
                resetEntryWarning();
              }}
              required
            />
          </label>
          <label>
            Dose (required)
            <input
              value={form.dose}
              onChange={(e) => setForm({ ...form, dose: e.target.value })}
              placeholder="e.g. 10 mg"
              required
            />
          </label>
          <label>
            Route (required)
            <input
              value={form.route}
              onChange={(e) => setForm({ ...form, route: e.target.value })}
              placeholder="By mouth"
              required
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.isPrn}
              onChange={(e) => setForm({ ...form, isPrn: e.target.checked })}
            />
            PRN (as needed — no scheduled dose times)
          </label>
          <label>
            Schedule
            <input
              value={form.schedule}
              onChange={(e) => setForm({ ...form, schedule: e.target.value })}
              placeholder="e.g. Twice daily"
            />
          </label>
          {!form.isPrn && (
            <label>
              Dose times (24-hour, comma separated)
              <input
                value={form.scheduleTimes}
                onChange={(e) => setForm({ ...form, scheduleTimes: e.target.value })}
                placeholder="08:00, 20:00"
              />
            </label>
          )}
          <label>
            Start date
            <input
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            />
          </label>
          <label>
            End / review date
            <input
              type="date"
              value={form.endReviewDate}
              onChange={(e) => setForm({ ...form, endReviewDate: e.target.value })}
            />
          </label>
          <label>
            Prescriber name (required)
            <input
              value={form.prescriberName}
              onChange={(e) => setForm({ ...form, prescriberName: e.target.value })}
              required
            />
          </label>
          <label>
            Reason for the medication (required)
            <input
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              required
            />
          </label>
          {!editingId && (
            <label>
              Prescription (script) — PDF, PNG or JPG
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                onChange={(e) => pickScript(e.target.files?.[0] ?? null, setFormScript)}
              />
              <span className="stack-help">
                Needed before the order can be activated. You can also add it
                later from the order.
              </span>
            </label>
          )}
          {entryConflicts.length > 0 && (
            <div className="med-allergy-entry">
              <AllergyWarning
                conflicts={entryConflicts}
                lead="Check with the prescriber before going further. Activating this order will need a recorded override reason."
              />
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={entryAck}
                  onChange={(e) => setEntryAck(e.target.checked)}
                  required
                />
                I have read this allergy warning and still want to save this draft
              </label>
            </div>
          )}
          <div className="chart-actions">
            <button
              className="button primary"
              type="submit"
              disabled={busy || (entryConflicts.length > 0 && !entryAck)}
            >
              {editingId ? "Save order" : "Create draft order"}
            </button>
            <button
              className="button"
              type="button"
              onClick={closeForm}
            >
              Cancel
            </button>
          </div>
        </OrderForm>
      )}

      {orders && orders.length === 0 && !showForm && (
        <Empty
          mark="none"
          title="No medication orders"
          text="No prescriber orders have been entered for this Individual yet."
        />
      )}

      {orders && orders.length > 0 && (
        <div className="stack">
          {orders.map((order) => {
            const expiry = orderExpiry(order);
            // Drafts are re-checked against the CURRENT chart allergies, so
            // an allergy recorded after the draft was written shows here too.
            const chartConflicts =
              order.status === "draft"
                ? findAllergyConflicts(order.medicationName, allergies)
                : [];
            const activeAlert = medicationAllergyAlert(
              order.medicationName, allergies, orderAllergyReview(order),
            );
            const activationConflicts =
              activateId === order.id && serverActivationConflicts.length > 0
                ? serverActivationConflicts
                : chartConflicts;
            return (
              <article key={order.id} className="obligation-card med-card">
                <header>
                  <span className={`kind-pill ${order.isPrn ? "prn" : "scheduled"}`}>
                    {order.isPrn ? "PRN" : "Scheduled"}
                  </span>
                  <h3 id={orderFocusId(order.id, "name")} tabIndex={-1}>
                    {order.medicationName} {order.dose}
                  </h3>
                  <Badge status={STATUS_BADGE[order.status]} />
                </header>
                <p>
                  {STATUS_LABEL[order.status]}
                  {orderActiveWithoutScript(order) ? " · Script missing" : ""} · {order.route}
                  {order.schedule ? ` · ${order.schedule}` : ""}
                  {!order.isPrn && order.scheduleTimes.length > 0
                    ? ` · ${order.scheduleTimes.join(", ")}`
                    : ""}
                </p>
                <p className="muted">
                  Prescriber {order.prescriberName} · Started{" "}
                  {formatDateLong(order.startDate)}
                  {order.endReviewDate
                    ? ` · Review ${formatDateLong(order.endReviewDate)}`
                    : " · Open-ended"}
                </p>
                <p className="muted">Reason: {order.reason}</p>
                {order.status !== "discarded" && (
                  <MedicationScriptLink
                    fileId={order.prescriptionFileId}
                    medicationName={order.medicationName}
                  />
                )}
                {order.status === "draft" && !order.prescriptionFileId && (
                  <p className="med-script-needed" role="status">
                    <FileWarning size={16} aria-hidden="true" />
                    <span>
                      Waiting for the prescription (script). An RN uploads it
                      before this order can be activated.
                    </span>
                  </p>
                )}
                {orderActiveWithoutScript(order) && (
                  <p className="med-script-needed" role="status">
                    <FileWarning size={16} aria-hidden="true" />
                    <span>{ACTIVE_WITHOUT_SCRIPT_TEXT}</span>
                  </p>
                )}
                {order.status === "active" && mustNotGive({ allergyAlert: activeAlert }) && (
                  <MedAllergyFlag
                    med={{ allergyAlert: activeAlert }}
                    next="Check with the prescriber now. If it must stop, discontinue this order. If it may continue, discontinue it and enter a new order with the reason recorded."
                  />
                )}
                {order.status === "draft" && activateId !== order.id && (
                  <AllergyWarning
                    conflicts={chartConflicts}
                    lead="This draft cannot be activated without a recorded override reason."
                  />
                )}
                {order.allergyOverrideReason && (
                  <p className="med-allergy-override">
                    <ShieldAlert size={16} aria-hidden="true" />
                    <span>
                      Activated over an allergy to{" "}
                      {(order.allergyOverrideAllergens ?? []).join(", ") || "a recorded allergen"} by{" "}
                      {order.allergyOverrideByName || "staff"}
                      {order.allergyOverrideAt
                        ? ` on ${formatDateLong(order.allergyOverrideAt)}`
                        : ""}
                      . Override reason: {order.allergyOverrideReason}
                    </span>
                  </p>
                )}
                {order.status === "active" && expiry !== "ok" && (
                  <p className="form-error" role="status">
                    {EXPIRY_LABEL[expiry]} — a prescriber review is needed.
                  </p>
                )}
                {order.status === "discontinued" && order.discontinueReason && (
                  <p className="muted">
                    Discontinued by {order.discontinuedByName}: {order.discontinueReason}
                  </p>
                )}
                {order.status === "discarded" && (
                  <p className="muted">
                    Discarded by {order.discardedByName || "staff"}
                    {order.discardedAt ? ` on ${formatDateLong(order.discardedAt)}` : ""}
                    {order.discardReason ? `: ${order.discardReason}` : ""}. It never reached the MAR.
                  </p>
                )}
                {canManage && (
                  <div className="chart-actions">
                    {order.status === "draft" &&
                      activateId !== order.id &&
                      discardId !== order.id && (
                      <>
                        <button
                          id={orderFocusId(order.id, "activate")}
                          className="button primary"
                          disabled={busy}
                          onClick={() => {
                            setActivateId(order.id);
                            setActivationScript(null);
                            setScriptOrderId(null);
                            setInitialCount("");
                            setOverrideReason("");
                            setServerActivationConflicts([]);
                            setDiscardId(null);
                          }}
                        >
                          Activate
                        </button>
                        <button
                          id={orderFocusId(order.id, "edit")}
                          className="button"
                          disabled={busy}
                          onClick={() => openEdit(order)}
                        >
                          Edit
                        </button>
                        {scriptOrderId !== order.id && (
                          <button
                            id={orderFocusId(order.id, "script")}
                            className="button"
                            disabled={busy}
                            onClick={() => {
                              setScriptOrderId(order.id);
                              setOrderScript(null);
                            }}
                          >
                            <Upload size={16} aria-hidden="true" />{" "}
                            {order.prescriptionFileId ? "Replace script" : "Upload script"}
                          </button>
                        )}
                        <button
                          id={orderFocusId(order.id, "discard")}
                          className="button"
                          disabled={busy}
                          onClick={() => {
                            setDiscardId(order.id);
                            setDiscardReason("");
                            setActivateId(null);
                          }}
                        >
                          <Trash2 size={16} aria-hidden="true" /> Discard draft
                        </button>
                      </>
                    )}
                    {order.status === "draft" && discardId === order.id && (
                      <OrderForm
                        className="renewal-upload med-discard-confirm"
                        label={`Discard the draft order for ${order.medicationName}`}
                        busy={busy}
                        onSubmit={() => void discard(order)}
                        onClose={() => closeDiscard(order)}
                      >
                        <p className="med-discard-question">
                          <Trash2 size={16} aria-hidden="true" />
                          <span>
                            Discard this draft order for {order.medicationName}? It will never
                            reach the MAR and cannot be activated later. The discard is recorded
                            in the Activity log.
                          </span>
                        </p>
                        <label>
                          Reason (optional)
                          <input
                            value={discardReason}
                            onChange={(e) => setDiscardReason(e.target.value)}
                            placeholder="e.g. Entered in error"
                          />
                        </label>
                        <div className="chart-actions">
                          <button className="button primary" type="submit" disabled={busy}>
                            Confirm discard
                          </button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => closeDiscard(order)}
                          >
                            Keep draft
                          </button>
                        </div>
                      </OrderForm>
                    )}
                    {order.status === "draft" && activateId === order.id && (
                      <OrderForm
                        className="renewal-upload"
                        label={`Activate the order for ${order.medicationName}`}
                        busy={busy}
                        unsaved={
                          activationScript !== null ||
                          initialCount.trim() !== "" ||
                          overrideReason.trim() !== ""
                        }
                        onClose={() => closeActivate(order)}
                        onSubmit={() => {
                          let ok = false;
                          void run(
                            async () => {
                              if (!order.prescriptionFileId && activationScript) {
                                await api.attachMedicationOrderScript(order.id, activationScript);
                              }
                              await api.activateMedicationOrder(order.id, {
                                initialCount:
                                  initialCount.trim() === ""
                                    ? undefined
                                    : Number(initialCount),
                                allergyOverrideReason:
                                  activationConflicts.length > 0
                                    ? overrideReason
                                    : undefined,
                              });
                              ok = true;
                            },
                            (conflicts) => setServerActivationConflicts(conflicts),
                          ).then(() => {
                            if (ok) {
                              closeActivate(order);
                              setActivationScript(null);
                              setOverrideReason("");
                              setServerActivationConflicts([]);
                            }
                          });
                        }}
                      >
                        {!order.prescriptionFileId && (
                          <div className="med-allergy-entry">
                            <p className="med-script-needed" role="alert">
                              <FileWarning size={16} aria-hidden="true" />
                              <span>{missingScriptMessage(order.medicationName)}</span>
                            </p>
                            <label>
                              Prescription (script) — PDF, PNG or JPG (required to activate)
                              <input
                                type="file"
                                accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                                onChange={(e) =>
                                  pickScript(e.target.files?.[0] ?? null, setActivationScript)
                                }
                                required
                              />
                            </label>
                          </div>
                        )}
                        {activationConflicts.length > 0 && (
                          <div className="med-allergy-entry">
                            <AllergyWarning
                              conflicts={activationConflicts}
                              lead="To activate anyway, record why (for example, the prescriber confirmed the order knowing the allergy). Your name, the time, the drug, the allergy, and this reason are written to the order and the Activity log."
                            />
                            <label>
                              Override reason (required to activate over this allergy)
                              <textarea
                                value={overrideReason}
                                onChange={(e) => setOverrideReason(e.target.value)}
                                rows={3}
                                required
                              />
                            </label>
                          </div>
                        )}
                        <label>
                          Initial count — pills on hand
                          {order.medicationId
                            ? " (required if this medication has no count yet)"
                            : " (required)"}
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={initialCount}
                            onChange={(e) => setInitialCount(e.target.value)}
                            required={order.medicationId === null}
                          />
                        </label>
                        <div className="chart-actions">
                          <button
                            className="button primary"
                            type="submit"
                            disabled={
                              busy ||
                              (!order.prescriptionFileId && !activationScript) ||
                              (order.medicationId === null &&
                                initialCount.trim() === "") ||
                              (activationConflicts.length > 0 &&
                                overrideReason.trim() === "")
                            }
                          >
                            {activationConflicts.length > 0
                              ? "Activate over allergy warning"
                              : "Confirm activation"}
                          </button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => closeActivate(order)}
                          >
                            Cancel
                          </button>
                        </div>
                      </OrderForm>
                    )}
                    {(order.status === "draft" || order.status === "active") &&
                      scriptOrderId === order.id && (
                      <OrderForm
                        className="renewal-upload"
                        label={`Upload the script for ${order.medicationName}`}
                        busy={busy}
                        onSubmit={() => void saveScript(order)}
                        onClose={() => closeScript(order)}
                      >
                        <label>
                          Prescription (script) for {order.medicationName} — PDF, PNG or JPG
                          <input
                            type="file"
                            accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                            onChange={(e) => pickScript(e.target.files?.[0] ?? null, setOrderScript)}
                            required
                          />
                        </label>
                        <div className="chart-actions">
                          <button
                            className="button primary"
                            type="submit"
                            disabled={busy || !orderScript}
                          >
                            Save script
                          </button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => closeScript(order)}
                          >
                            Cancel
                          </button>
                        </div>
                      </OrderForm>
                    )}
                    {order.status === "active" && scriptOrderId !== order.id && (
                      <button
                        id={orderFocusId(order.id, "script")}
                        className="button"
                        disabled={busy}
                        onClick={() => {
                          setScriptOrderId(order.id);
                          setOrderScript(null);
                        }}
                      >
                        <Upload size={16} aria-hidden="true" />{" "}
                        {order.prescriptionFileId ? "Replace script" : "Upload script"}
                      </button>
                    )}
                    {order.status === "active" && discontinueId !== order.id && (
                      <button
                        id={orderFocusId(order.id, "discontinue")}
                        className="button"
                        disabled={busy}
                        onClick={() => {
                          setDiscontinueId(order.id);
                          setDiscontinueReason("");
                        }}
                      >
                        Discontinue
                      </button>
                    )}
                    {order.status === "active" && discontinueId === order.id && (
                      <OrderForm
                        className="renewal-upload"
                        label={`Discontinue ${order.medicationName}`}
                        busy={busy}
                        onSubmit={() => void discontinue(order)}
                        onClose={() => closeDiscontinue(order)}
                      >
                        <label>
                          Reason for discontinuing
                          <input
                            value={discontinueReason}
                            onChange={(e) => setDiscontinueReason(e.target.value)}
                            required
                          />
                        </label>
                        <div className="chart-actions">
                          <button className="button primary" type="submit" disabled={busy}>
                            Confirm discontinue
                          </button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => closeDiscontinue(order)}
                          >
                            Cancel
                          </button>
                        </div>
                      </OrderForm>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
