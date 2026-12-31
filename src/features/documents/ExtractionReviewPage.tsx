/**
 * ExtractionReviewPage — PM/RN reviews an AI extraction side-by-side.
 *
 * Left: the extracted structured data (individual, plan dates, outcomes and
 * goals, protocols, dietary, behavioral supports, training requirements,
 * physician orders, signatures including missing ones).
 * Right: the proposed trackable items — each editable (title, detail, due
 * date), add-new, remove.
 *
 * Confidence is shown per field; low-confidence fields are flagged
 * "Needs human check" with icon + text (never color alone). Allergy and
 * medication rows/proposals carry the flag ALWAYS, whatever the confidence.
 *
 * ISP workflow P1 (founder spec 2026-12-07): ONE Program-Manager-facing
 * flow — review → one tap per item (Add / Decline, with "Edit first" for
 * corrections) → the system distributes each added item to its destination
 * (care team, DRAFT medication order, draft ISP data, physician orders, …)
 * and the card says where it went. Nothing is placed before Add. Step 2,
 * "Set up ISP data & assignments", edits and publishes the draft ISP data.
 * Every surface is a capability check (documents.review / isp.configure —
 * role default or a per-person grant), enforced again by the database.
 *
 * Delegation handoff: activating a `protocol_needs_delegation` item runs the
 * backend delegation workflow — the editable training draft is created
 * automatically and lands in the delegation review queue (confirmed
 * inline on the item card). No separate draft step is needed.
 */
import { plainText } from "../../data/plainText";
import {
  PHYSICIAN_ORDER_CATEGORIES,
  PHYSICIAN_ORDER_CATEGORY_LABELS,
  type PhysicianOrderCategory,
} from "../../data/documents";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Plus,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Badge, Empty, formatDateLong, PageHeading } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import ComplyrerRecordMark from "../../components/ComplyrerRecordMark";
import {
  ISP_FREQUENCY_LABELS,
  ISP_SCALE_KEYS,
  ISP_SCALES,
  ISP_TASK_FREQUENCIES,
} from "../../data/ispConfiguration";
import { canConfigureIspData } from "../../data/permissions";
import IspConfigurationWorkspace from "./IspConfigurationWorkspace";
import OrderForm, { useReturnFocus } from "../medicationOrders/OrderForm";
import PlanChartStatus, { bulkResultText } from "./PlanChartStatus";
import { isoDay } from "../../data/planPlacement";
import { useData } from "../../data/DataProvider";
import {
  canReviewDocuments,
  confidenceLabel,
  documentTypeLabel,
  extractionDatesSection,
  extractionListSections,
  isMissingSignature,
  needsHumanCheck,
  trackableItemKindLabel,
  uploadStatusLabel,
  TRACKABLE_ITEM_KIND_LABELS,
  TRACKABLE_ITEM_STATUS_LABELS,
  getDocumentsApi,
  type DocumentUploadSummary,
  type ExtractedField,
  type ExtractionListItem,
  type PcspExtraction,
  type TrackableItem,
  type TrackableItemKind,
  type UploadStatus,
} from "./documents";
import type { ChartPerson } from "../../navigation/routes";

/** Confidence label + "Needs human check" flag. Pass `kind` wherever the
 *  proposal kind is known: allergy and medication rows are always flagged,
 *  even at high confidence or with no score at all. */
export function ConfidenceNote({
  confidence,
  kind,
}: {
  confidence?: number | null;
  kind?: TrackableItemKind | null;
}) {
  const flag = needsHumanCheck(confidence, kind);
  if (confidence == null && !flag) return null;
  return (
    <span style={{ whiteSpace: "nowrap" }}>
      <span className="doc-confidence">{confidenceLabel(confidence)}</span>
      {flag && (
        <span className="doc-flag" role="img" aria-label="Needs human check">
          <AlertTriangle size={12} aria-hidden /> Needs human check
        </span>
      )}
    </span>
  );
}

function FieldLine<T>({ label, field }: { label: string; field: ExtractedField<T> }) {
  const value = field.value;
  // T699: a date the document does not state is said, not left out.
  if (value == null || value === "") {
    return <li><strong>{label}:</strong> Not stated in the document</li>;
  }
  const said = String(value);
  return (
    <li>
      <strong>{label}:</strong> {isoDay(said) ? formatDateLong(said) : said}
      <ConfidenceNote confidence={field.confidence} />
    </li>
  );
}

export function ItemList({
  title,
  items,
  emptyText,
  kind,
}: {
  title: string;
  items: ExtractionListItem[];
  emptyText: string;
  kind?: TrackableItemKind;
}) {
  return (
    <div className="doc-section">
      <h3>{title}</h3>
      {items.length === 0 ? (
        <p className="doc-hint">{emptyText}</p>
      ) : (
        <ul>
          {items.map((item, i) => (
            <li key={i}>
              <strong>{item.title}</strong>
              {item.detail ? ` — ${item.detail}` : ""}
              <ConfidenceNote confidence={item.confidence} kind={kind} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function statusBadge(status: UploadStatus) {
  return <Badge status={uploadStatusLabel(status)} />;
}

/* ------------------------------------------------------------------ */
/* Trackable item card (right column)                                   */
/* ------------------------------------------------------------------ */

/**
 * ISP workflow P1 — the fields a reviewer can correct before tapping Add,
 * per kind (Stage 2: wording, frequency, times, scoring scale, dates).
 * Keys are the backend detail keys the distribution step reads.
 */
type FieldSpec =
  | { key: string; label: string; type: "text" | "textarea" | "lines" }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[] }
  | { key: string; label: string; type: "checkbox" };

const SCALE_FIELD: FieldSpec = {
  key: "scoring_scale",
  label: "Scoring scale",
  type: "select",
  options: [
    { value: "", label: "As the plan states it" },
    ...ISP_SCALE_KEYS.map((k) => ({ value: k, label: ISP_SCALES[k].name })),
  ],
};
const FREQUENCY_FIELD: FieldSpec = {
  key: "frequency_key",
  label: "How often staff record it",
  type: "select",
  options: [
    { value: "", label: "As the plan states it" },
    ...ISP_TASK_FREQUENCIES.map((f) => ({ value: f, label: ISP_FREQUENCY_LABELS[f] })),
  ],
};

const EDIT_FIELDS: Record<TrackableItemKind, FieldSpec[]> = {
  isp_goal: [
    { key: "description", label: "Outcome wording", type: "textarea" },
    { key: "support_strategies", label: "Action steps (one per line)", type: "lines" },
    { key: "measurement", label: "How progress is measured", type: "text" },
    { key: "tracking_frequency", label: "Frequency as the plan words it", type: "text" },
    FREQUENCY_FIELD,
    SCALE_FIELD,
    { key: "measure_target", label: "Numeric target (e.g. 3 times per week)", type: "text" },
  ],
  protocol_needs_delegation: [
    { key: "description", label: "Protocol wording", type: "textarea" },
    { key: "steps", label: "Steps (one per line)", type: "lines" },
    { key: "check_schedule", label: "Scheduled checks (e.g. every 2 hours overnight)", type: "text" },
    FREQUENCY_FIELD,
    SCALE_FIELD,
  ],
  behavior_support: [
    { key: "behavior", label: "Behavior to record", type: "text" },
    { key: "strategies", label: "Supports (one per line)", type: "lines" },
    { key: "record_when", label: "When to record", type: "text" },
    FREQUENCY_FIELD,
  ],
  diet_order: [
    { key: "description", label: "Order wording", type: "textarea" },
    { key: "frequency", label: "Frequency", type: "text" },
    { key: "standing_task", label: "Staff do this every shift (adds a standing task)", type: "checkbox" },
    FREQUENCY_FIELD,
  ],
  physician_order: [
    { key: "description", label: "Order wording", type: "textarea" },
    { key: "frequency", label: "Frequency", type: "text" },
    { key: "standing_task", label: "Staff do this every shift (adds a standing task)", type: "checkbox" },
    FREQUENCY_FIELD,
  ],
  medication: [
    { key: "medication", label: "Medication", type: "text" },
    { key: "dose", label: "Dose", type: "text" },
    { key: "route", label: "Route", type: "text" },
    { key: "frequency", label: "Frequency", type: "text" },
    { key: "times", label: "Times (HH:MM, one per line)", type: "lines" },
    { key: "prescriber", label: "Prescriber", type: "text" },
    { key: "purpose", label: "Purpose", type: "text" },
  ],
  provider: [
    { key: "name", label: "Name", type: "text" },
    { key: "role", label: "Role or specialty", type: "text" },
    { key: "organization", label: "Organization", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
  ],
  // T698: these kinds showed the stored record as raw JSON.
  diagnosis: [
    { key: "diagnosis", label: "Diagnosis", type: "text" },
    { key: "icd_code", label: "ICD code", type: "text" },
  ],
  allergy: [
    { key: "allergen", label: "Allergic to", type: "text" },
    {
      key: "allergy_type",
      label: "Kind",
      type: "select",
      options: [
        { value: "", label: "Not stated" },
        { value: "medication", label: "Medication" },
        { value: "food", label: "Food" },
        { value: "environmental", label: "Environmental" },
        { value: "other", label: "Other" },
      ],
    },
    { key: "reaction", label: "Reaction", type: "text" },
    { key: "severity", label: "Severity", type: "text" },
  ],
  training_requirement: [{ key: "topic", label: "Training topic", type: "text" }],
  deadline: [{ key: "description", label: "What is due", type: "textarea" }],
  review_task: [
    { key: "role", label: "Who signs", type: "text" },
    { key: "name", label: "Name", type: "text" },
    { key: "description", label: "What to do", type: "textarea" },
  ],
};

/** The rows for one item: its kind's fields, plus the note a reviewer typed. */
function specsFor(item: Pick<TrackableItem, "kind" | "fields">): FieldSpec[] {
  const fields = item.fields ?? {};
  const specs: FieldSpec[] = EDIT_FIELDS[item.kind];
  const note: FieldSpec = { key: "text", label: "Note", type: "textarea" };
  if (item.kind === "review_task") {
    const stated = specs.filter((spec) => fieldText(fields[spec.key]));
    return typeof fields.text === "string" || stated.length === 0 ? [...stated, note] : stated;
  }
  return typeof fields.text === "string" ? [...specs, note] : specs;
}

function fieldText(value: unknown): string {
  if (Array.isArray(value)) return value.filter((v) => typeof v === "string").join("\n");
  return typeof value === "string" ? value : "";
}

/** Where an Add sends each kind, said before the tap. */
const ADD_DESTINATION: Partial<Record<TrackableItemKind, string>> = {
  isp_goal: "Add places it in the draft ISP data.",
  protocol_needs_delegation: "Add places it in the draft ISP data and starts the delegation draft.",
  behavior_support: "Add places it in the draft ISP data as a behavior data item.",
  diet_order: "Add places it on the physician orders (and the draft ISP data when staff do it every shift).",
  physician_order: "Add places it on the physician orders (and the draft ISP data when staff do it every shift).",
  medication: "Add creates a DRAFT medication order. A nurse or PM completes and activates it.",
  provider: "Add places this provider on the profile care team.",
  diagnosis: "Add puts it on the chart's diagnoses.",
  allergy: "Add puts it on the chart's allergies as active.",
  training_requirement: "Add keeps it with this review. You still assign the training to staff in Training.",
  deadline: "Add keeps it with this review. It does not send a reminder.",
  review_task: "Add keeps it with this review.",
};

/** The status pill of an added item: "Added" only when something was really placed (T697). */
function itemStatusLabel(item: TrackableItem): string {
  switch (item.distribution?.state) {
    case "confirmed_only": return "Not on the chart yet";
    case "pending_phase": return "Needs you";
    case "recorded_only": return "Noted";
    case "already_on_chart": return "Already on the chart";
    case "removed_after_placing": return "Removed";
    default: return TRACKABLE_ITEM_STATUS_LABELS[item.status];
  }
}

export function TrackableItemCard({
  item,
  canReview,
  onChanged,
}: {
  item: TrackableItem;
  canReview: boolean;
  onChanged: (item: TrackableItem) => void;
}) {
  const { api } = useData();
  const docs = useMemo(() => getDocumentsApi(api), [api]);
  const specs = specsFor(item);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [fields, setFields] = useState<Record<string, unknown>>(item.fields ?? {});
  const [dueDate, setDueDate] = useState(item.dueDate ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const returnFocus = useReturnFocus(saving);
  const editButtonId = `review-item-${item.id}-edit`;

  function resetDraft() {
    setTitle(item.title);
    setFields(item.fields ?? {});
    setDueDate(item.dueDate ?? "");
    setError("");
  }

  function closeEdit() {
    returnFocus(editButtonId);
    setEditing(false);
  }

  async function run(action: () => Promise<TrackableItem>, fallback: string) {
    setSaving(true);
    setError("");
    try {
      const updated = await action();
      onChanged(updated);
      return true;
    } catch (err) {
      setError((err as Error).message ?? fallback);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    const ok = await run(
      () =>
        docs.updateTrackableItemFields(item.id, {
          title: title.trim(),
          fields: cleanFields(fields, specs),
          dueDate: dueDate || null,
        }),
      "Could not save the item.",
    );
    if (ok) closeEdit();
  }

  async function undoPlacement() {
    if (
      !(await confirmDialog({
        title: `Remove what "${item.title}" placed?`,
        body: "What it put on the chart, its draft order or its draft ISP data tasks are removed. The item stays on record as added, then removed.",
      }))
    ) {
      return;
    }
    await run(() => docs.removePlacedRecord(item.id), "Could not remove the placement.");
  }

  const placed = item.status === "activated" && item.distribution?.state === "placed";
  const unsaved =
    title !== item.title ||
    dueDate !== (item.dueDate ?? "") ||
    JSON.stringify(fields) !== JSON.stringify(item.fields ?? {});
  const problem = error && (
    <div className="doc-error" role="alert" style={{ marginTop: 8 }}>
      <AlertTriangle size={16} />
      <span>{error}</span>
    </div>
  );

  return (
    <div className="doc-item">
      <div className="doc-item-head">
        <span className="doc-item-kind">{trackableItemKindLabel(item.kind)}</span>
        <Badge status={itemStatusLabel(item)} />
        <ConfidenceNote confidence={item.confidence} kind={item.kind} />
      </div>
      {editing ? (
        <OrderForm
          className="doc-form"
          label={`Edit ${item.title}`}
          busy={saving}
          unsaved={unsaved}
          onSubmit={() => void save()}
          onClose={closeEdit}
        >
          <label>
            Title
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          {specs.map((spec) => (
            <ItemField
              key={spec.key}
              spec={spec}
              value={fields[spec.key]}
              onChange={(value) => setFields((prev) => ({ ...prev, [spec.key]: value }))}
            />
          ))}
          <label>
            Due date
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          {problem}
          <div className="doc-item-actions">
            <button type="submit" className="button primary small" disabled={saving || !title.trim()}>
              {saving ? "Saving…" : "Save changes"}
            </button>
            <button type="button" className="button small" onClick={closeEdit} disabled={saving}>
              Cancel
            </button>
          </div>
        </OrderForm>
      ) : (
        <>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{item.title}</div>
          <ItemFieldSummary specs={specs} fields={item.fields ?? {}} />
          {item.dueDate && (
            <p className="doc-hint" style={{ marginTop: 4 }}>
              Due {formatDateLong(item.dueDate)}
            </p>
          )}
        </>
      )}
      {!editing && problem}
      {item.status === "proposed" && !editing && ADD_DESTINATION[item.kind] && (
        <p className="doc-hint" style={{ marginTop: 6 }}>{ADD_DESTINATION[item.kind]}</p>
      )}
      <div className="doc-item-actions">
        {item.status === "proposed" && !editing && canReview && (
          <>
            <button
              className="button primary small"
              onClick={() => void run(() => docs.acceptTrackableItem(item.id), "Could not add the item.")}
              disabled={saving}
              aria-label={`Add ${item.title}`}
            >
              <CheckCircle2 size={14} aria-hidden /> {saving ? "Working…" : "Add"}
            </button>
            <button
              className="button small"
              onClick={() => void run(() => docs.declineTrackableItem(item.id), "Could not decline the item.")}
              disabled={saving}
              aria-label={`Decline ${item.title}`}
            >
              <XCircle size={14} aria-hidden /> Decline
            </button>
            <button
              id={editButtonId}
              className="button small"
              onClick={() => { resetDraft(); setEditing(true); }}
              disabled={saving}
            >
              Edit first
            </button>
          </>
        )}
        {item.distribution && (
          <span className="doc-hint doc-distribution" data-state={item.distribution.state}>
            {["already_on_chart", "pending_phase", "confirmed_only", "recorded_only"].includes(item.distribution.state) ? (
              <ShieldAlert size={14} aria-hidden />
            ) : item.distribution.state === "declined" || item.distribution.state === "removed_after_placing" ? (
              <XCircle size={14} aria-hidden />
            ) : (
              <CheckCircle2 size={14} aria-hidden />
            )}{" "}
            {item.distribution.label}
          </span>
        )}
        {item.distribution?.state === "confirmed_only" && canReview && (
          <button
            className="button primary small"
            onClick={() => void run(() => docs.placeOnChart(item.id), "Could not put this on the chart.")}
            disabled={saving}
            aria-label={`Put ${item.title} on the chart`}
          >
            <CheckCircle2 size={14} aria-hidden /> {saving ? "Working…" : "Put on the chart"}
          </button>
        )}
        {placed && canReview && (
          <button className="button small" onClick={() => void undoPlacement()} disabled={saving}>
            Remove placement
          </button>
        )}
      </div>
    </div>
  );
}

function cleanFields(fields: Record<string, unknown>, specs: FieldSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fields };
  for (const spec of specs) {
    const value = fields[spec.key];
    if (spec.type === "lines") {
      out[spec.key] = fieldText(value)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } else if (spec.type === "select") {
      if (typeof value !== "string" || !value) delete out[spec.key];
    } else if (spec.type === "checkbox") {
      if (typeof value !== "boolean") delete out[spec.key];
    } else if (typeof value === "string") {
      out[spec.key] = value.trim();
    }
  }
  return out;
}

function ItemField({
  spec,
  value,
  onChange,
}: {
  spec: FieldSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (spec.type === "checkbox") {
    return (
      <label className="doc-check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {spec.label}
      </label>
    );
  }
  if (spec.type === "select") {
    return (
      <label>
        {spec.label}
        <select value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)}>
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (spec.type === "text") {
    return (
      <label>
        {spec.label}
        <input value={fieldText(value)} onChange={(e) => onChange(e.target.value)} />
      </label>
    );
  }
  return (
    <label>
      {spec.label}
      <textarea
        value={fieldText(value)}
        onChange={(e) => onChange(e.target.value)}
        rows={spec.type === "lines" ? 4 : 3}
      />
    </label>
  );
}

function ItemFieldSummary({ specs, fields }: { specs: FieldSpec[]; fields: Record<string, unknown> }) {
  const rows = specs.flatMap((spec) => {
    const value = fields[spec.key];
    if (spec.type === "select") {
      const option = spec.options.find((o) => o.value === value && o.value);
      return option ? [{ label: spec.label, text: option.label }] : [];
    }
    if (spec.type === "checkbox") {
      return typeof value === "boolean" ? [{ label: spec.label, text: value ? "Yes" : "No" }] : [];
    }
    const text = fieldText(value).split("\n").filter(Boolean).join("; ");
    return text ? [{ label: spec.label, text }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <ul className="doc-field-summary">
      {rows.map((row) => (
        <li key={row.label}>
          <strong>{row.label}:</strong> {row.text}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

/** Ids focus returns to when the page's own forms close. */
const ADD_ITEM_ID = "review-add-item";
const REJECT_ID = "review-reject";

export default function ExtractionReviewPage({
  initialUploadId,
  onSelectUpload,
  onOpenChart,
}: {
  initialUploadId: string | null;
  onSelectUpload: (uploadId: string | null) => void;
  /** Open the Individual's chart, at one section when given. */
  onOpenChart?: (person: ChartPerson, sectionId?: string) => void;
}) {
  const { api, session, workspace, refresh } = useData();
  const docs = useMemo(
    () =>
      getDocumentsApi(api, {
        resolveIndividualName: (id) =>
          workspace?.individuals.find((p) => p.id === id)?.name,
      }),
    [api, workspace],
  );

  const [queue, setQueue] = useState<DocumentUploadSummary[] | null>(null);
  const [extraction, setExtraction] = useState<PcspExtraction | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState("");
  const [acting, setActing] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);
  // Step 2 saved, published or discarded: only the chart panel re-reads, so an open edit is not reset.
  const [publishVersion, setPublishVersion] = useState(0);
  const [result, setResult] = useState("");
  // Add-new item form
  const [adding, setAdding] = useState(false);
  const [newKind, setNewKind] = useState<TrackableItemKind>("review_task");
  const [newTitle, setNewTitle] = useState("");
  const [newDetail, setNewDetail] = useState("");
  const [newDueDate, setNewDueDate] = useState("");
  const [newCategory, setNewCategory] = useState<PhysicianOrderCategory>("supply");
  const returnFocus = useReturnFocus(acting);

  function closeAdd() {
    returnFocus(ADD_ITEM_ID);
    setAdding(false);
  }

  function closeReject() {
    returnFocus(REJECT_ID);
    setRejecting(false);
    setRejectReason("");
    setRejectError("");
  }

  const uploadId = initialUploadId;

  const queuedUpload =
    (queue ?? []).find((q) => q.uploadId === uploadId) ?? null;
  // The upload exists but the extraction row isn't there yet — the AI (or the
  // edge function) is still working. Poll instead of showing "Not found".
  const extractionPending =
    !loading &&
    !!uploadId &&
    !extraction &&
    !error &&
    !!queuedUpload &&
    (queuedUpload.status === "uploading" || queuedUpload.status === "extracting");

  const loadQueue = useCallback(async () => {
    const rows = await docs.listUploads();
    setQueue(rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadExtraction = useCallback(
    async (id: string) => {
      const ex = await docs.getExtraction(id);
      setExtraction(ex);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setResult("");
    (async () => {
      try {
        await loadQueue();
        if (uploadId) await loadExtraction(uploadId);
        else setExtraction(null);
      } catch (err) {
        if (!cancelled) setError((err as Error).message ?? "Could not load the review queue.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uploadId, loadQueue, loadExtraction]);

  // While the extraction is still being produced, re-check periodically so
  // the reviewer lands on the finished extraction without refreshing.
  useEffect(() => {
    if (!extractionPending || !uploadId) return;
    const timer = setInterval(() => {
      loadExtraction(uploadId).catch(() => {
        // A transient fetch failure is fine; the next tick retries.
      });
    }, 5000);
    return () => clearInterval(timer);
  }, [extractionPending, uploadId, loadExtraction]);

  if (!canReviewDocuments(session) && !(session && canConfigureIspData(session))) {
    return (
      <>
        <PageHeading title="Review extractions" />
        <section className="panel">
          <Empty title="No access" text="Reviewing PCSP proposals needs the review permission. Program managers hold it by default; an administrator can grant it to anyone in Manage access." />
        </section>
      </>
    );
  }

  async function approve() {
    if (!uploadId) return;
    setActing(true);
    setError("");
    try {
      const ex = await docs.approveExtraction(uploadId);
      setExtraction(ex);
      if (ex.documentType === "pcsp") await placeDates();
      await loadQueue();
    } catch (err) {
      setError((err as Error).message ?? "Could not approve the extraction.");
    } finally {
      setActing(false);
    }
  }

  /** The approval stands even when the dates could not be filled; the chart panel offers them again. */
  async function placeDates() {
    if (!uploadId) return;
    try {
      await docs.placePlanDates(uploadId);
      await reloadChart();
    } catch (err) {
      setError(`The plan dates were not added to the cover page. ${(err as Error).message ?? ""}`.trim());
    }
  }

  // T697: the chart reads the workspace, so it must reload after a placement.
  const reloadChart = () => refresh().catch(() => undefined);

  async function reject() {
    if (!uploadId) return;
    if (!rejectReason.trim()) {
      setRejectError("Give a reason for the rejection so the uploader knows what to fix.");
      return;
    }
    setActing(true);
    setRejectError("");
    try {
      await docs.rejectUpload(uploadId, rejectReason.trim());
      setRejecting(false);
      setRejectReason("");
      onSelectUpload(null);
      await loadQueue();
    } catch (err) {
      setRejectError((err as Error).message ?? "Could not reject the upload.");
    } finally {
      setActing(false);
    }
  }

  function showItem(updated: TrackableItem) {
    setExtraction((ex) =>
      ex ? { ...ex, items: ex.items.map((i) => (i.id === updated.id ? updated : i)) } : ex,
    );
  }

  // An Add / undo changes the draft ISP data — step 2 and the chart panel reload.
  const reloadIspData = () => setConfigVersion((v) => v + 1);

  const visibleItems = (extraction?.items ?? []).filter((i) => i.status !== "dismissed");
  const removedCount = (extraction?.items ?? []).filter((i) => i.status === "dismissed").length;
  // Per-section review (Stage 2: accept / reject per item OR per section).
  const itemSections = (Object.keys(TRACKABLE_ITEM_KIND_LABELS) as TrackableItemKind[])
    .map((kind) => {
      const items = visibleItems.filter((i) => i.kind === kind);
      return { kind, items, pending: items.filter((i) => i.status === "proposed") };
    })
    .filter((section) => section.items.length > 0);
  const addedCount = visibleItems.filter((i) => i.status === "activated").length;

  /** T697: one failure does not stop the rest, and the result says what happened to every item. */
  async function bulk(items: TrackableItem[], action: "add" | "decline" | "place") {
    setActing(true);
    setError("");
    setResult("");
    const failed: string[] = [];
    const saved: TrackableItem[] = [];
    for (const item of items) {
      try {
        const updated =
          action === "add" ? await docs.acceptTrackableItem(item.id)
          : action === "place" ? await docs.placeOnChart(item.id)
          : await docs.declineTrackableItem(item.id);
        showItem(updated);
        saved.push(updated);
      } catch (err) {
        failed.push(`${item.title}: ${(err as Error).message ?? "could not be saved."}`);
      }
    }
    // Once, after the last item: every one of them is in the reload.
    reloadIspData();
    setResult(bulkResultText(action, saved, failed.length));
    if (failed.length > 0) setError(failed.join(" "));
    if (action !== "decline") await reloadChart();
    setActing(false);
  }

  return (
    <div className="extraction-review">
      <PageHeading
        title={uploadId ? "Review extraction" : "Extraction review"}
        description={
          uploadId
            ? "Nothing is tracked until a person approves it."
            : undefined
        }
      >
        {uploadId && (
          <button className="button" onClick={() => onSelectUpload(null)}>
            <ArrowLeft size={16} /> Back to queue
          </button>
        )}
      </PageHeading>

      {loading && (
        <section className="panel">
          <p className="doc-hint">Loading…</p>
        </section>
      )}
      {error && (
        <section className="panel">
          <div className="doc-error" role="alert">
            <AlertTriangle size={18} />
            <span>{error}</span>
          </div>
        </section>
      )}
      {result && <p className="plan-chart-result" role="status">{result}</p>}

      {!loading && !uploadId && (
        <section className="panel">
          {queue === null && !error ? (
            // Empty-states journey: an unloaded queue is not a clear one.
            <Empty loading title="Loading document uploads…" />
          ) : queue === null ? (
            <Empty
              title="Document uploads couldn't be loaded"
              text="Nothing here is a result yet: the list did not load. Reload the page to try again."
            />
          ) : queue.length === 0 ? (
            <Empty mark="check" title="Queue is clear" text="No document uploads yet. Approved and rejected uploads appear here too, for the record." />
          ) : (
            queue.map((row) => (
              <div key={row.uploadId} className="doc-queue-row">
                <div className="doc-queue-main">
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    <FileText size={14} style={{ verticalAlign: -2, marginRight: 6 }} aria-hidden />
                    {row.fileName}
                  </div>
                  <p className="doc-hint" style={{ marginTop: 4 }}>
                    {plainText(row.individualName)} · {documentTypeLabel(row.documentType)} · uploaded {formatDateLong(row.createdAt)}
                  </p>
                </div>
                {statusBadge(row.status)}
                <button className="button small" onClick={() => onSelectUpload(row.uploadId)}>
                  {row.status === "ready_for_review" ? "Review" : "Open"}
                </button>
              </div>
            ))
          )}
        </section>
      )}

      {!loading && uploadId && extraction && (
        <>
          <section className="panel">
            <div className="doc-queue-row" style={{ marginBottom: 0 }}>
              <div className="doc-queue-main">
                <div style={{ fontWeight: 600, fontSize: 15 }}>{extraction.fileName}</div>
                <p className="doc-hint" style={{ marginTop: 4 }}>
                  {plainText(extraction.individualName)} · {documentTypeLabel(extraction.documentType)} · uploaded {formatDateLong(extraction.createdAt)}
                  {extraction.reviewedAt && ` · reviewed ${formatDateLong(extraction.reviewedAt)}${extraction.reviewedBy ? ` by ${extraction.reviewedBy}` : ""}`}
                </p>
              </div>
              {statusBadge(extraction.status)}
            </div>
            {extraction.status === "rejected" && extraction.rejectionReason && (
              <div className="doc-error" role="alert" style={{ marginTop: 12 }}>
                <XCircle size={18} />
                <span><strong>Rejected:</strong> {extraction.rejectionReason}</span>
              </div>
            )}
            {extraction.status === "ready_for_review" && (
              <div className="doc-notice" style={{ marginTop: 12 }}>
                <ShieldAlert size={18} />
                <span>
                  <strong>{addedCount > 0 ? "This review is not finished." : "Nothing is placed or visible to staff yet."}</strong> Each proposed item is placed only when you tap Add. Staff see ISP data only after it is published and they acknowledge it.
                </span>
              </div>
            )}
          </section>

          {extraction.documentType === "pcsp" && (addedCount > 0 || extraction.status === "approved") && (
            <PlanChartStatus
              extraction={extraction}
              profile={workspace?.planStacks.find((row) => row.individualId === extraction.individualId)?.profile ?? null}
              version={configVersion + publishVersion}
              busy={acting}
              canReview={canReviewDocuments(session)}
              onPlaceAll={(items) => void bulk(items, "place")}
              onUseDates={async () => {
                setActing(true);
                setError("");
                await placeDates();
                setActing(false);
              }}
              onOpenChart={onOpenChart && ((section) => onOpenChart(extraction, section))}
            />
          )}

          <div className="doc-review-grid" style={{ marginTop: 16 }}>
            {/* Left: extracted structured data */}
            <section className="panel" aria-label="Extracted document data">
              <div className="panel-heading">
                <h2>Extracted data</h2>
                <p>What the AI read in the document. Check it against the source file.</p>
              </div>
              <div className="doc-section">
                <h3>{extractionDatesSection(extraction.documentType).title}</h3>
                <ul>
                  {extractionDatesSection(extraction.documentType).rows.map(
                    (row) => (
                      <FieldLine
                        key={row.field}
                        label={row.label}
                        field={extraction.structured[row.field]}
                      />
                    ),
                  )}
                </ul>
              </div>
              {extractionListSections(extraction.documentType).map((section) => (
                <ItemList
                  key={section.key}
                  title={section.title}
                  items={extraction.structured[section.key]}
                  emptyText={section.emptyText}
                  kind={section.kind}
                />
              ))}
              <div className="doc-section">
                <h3>Signatures</h3>
                {extraction.structured.signatures.length === 0 ? (
                  <p className="doc-hint">No signatures extracted.</p>
                ) : (
                  <ul>
                    {extraction.structured.signatures.map((sig, i) => (
                      <li key={i}>
                        <strong>{sig.role}:</strong>{" "}
                        {sig.signed ? (
                          <>
                            {sig.name ?? "Signed"}{sig.signedAt ? ` · ${formatDateLong(sig.signedAt)}` : ""}
                            <span className="doc-confidence" style={{ color: "#1a7f37" }}>
                              <CheckCircle2 size={12} aria-hidden /> Signed
                            </span>
                          </>
                        ) : (
                          <span className="doc-flag">
                            <AlertTriangle size={12} aria-hidden /> Missing signature
                          </span>
                        )}
                        {isMissingSignature(sig) ? null : <ConfidenceNote confidence={sig.confidence} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Right: proposed trackable items */}
            <section className="panel" aria-label="Proposed trackable items">
              <div className="panel-heading">
                <h2>Step 1 · Review proposals</h2>
                <p>Tap Add or Decline on each item. Each item says where Add puts it.</p>
              </div>
              {visibleItems.length === 0 && (
                <p className="doc-hint">No proposed items.</p>
              )}
              {itemSections.map((section) => (
                <div key={section.kind} className="doc-item-section">
                  <div className="doc-item-section-head">
                    <h3>
                      {trackableItemKindLabel(section.kind)} ({section.items.length})
                    </h3>
                    {section.pending.length > 1 && canReviewDocuments(session) && (
                      <div className="doc-item-actions">
                        <button
                          className="button small"
                          disabled={acting}
                          onClick={() => void bulk(section.pending, "add")}
                        >
                          Add all {section.pending.length}
                        </button>
                        <button
                          className="button small"
                          disabled={acting}
                          onClick={() => void bulk(section.pending, "decline")}
                        >
                          Decline all
                        </button>
                      </div>
                    )}
                  </div>
                  {section.items.map((item) => (
                    <TrackableItemCard
                      key={item.id}
                      item={item}
                      canReview={canReviewDocuments(session)}
                      onChanged={(updated) => {
                        showItem(updated);
                        reloadIspData();
                        void reloadChart();
                      }}
                    />
                  ))}
                </div>
              ))}
              {removedCount > 0 && (
                <p className="doc-hint">{removedCount} item{removedCount === 1 ? "" : "s"} declined.</p>
              )}
              {!adding ? (
                <button id={ADD_ITEM_ID} className="button small" onClick={() => setAdding(true)} disabled={!canReviewDocuments(session)}>
                  <Plus size={14} /> Add item
                </button>
              ) : (
                <AddItemForm
                  uploadId={uploadId}
                  onAdded={(item) => {
                    setExtraction((ex) => (ex ? { ...ex, items: [...ex.items, item] } : ex));
                    closeAdd();
                    setNewKind("review_task");
                    setNewCategory("supply");
                    setNewTitle("");
                    setNewDetail("");
                    setNewDueDate("");
                  }}
                  onCancel={closeAdd}
                  kind={newKind}
                  setKind={setNewKind}
                  category={newCategory}
                  setCategory={setNewCategory}
                  title={newTitle}
                  setTitle={setNewTitle}
                  detail={newDetail}
                  setDetail={setNewDetail}
                  dueDate={newDueDate}
                  setDueDate={setNewDueDate}
                />
              )}
            </section>
          </div>

          {/* Approve / reject */}
          {extraction.status === "ready_for_review" && (
            <section className="panel" style={{ marginTop: 16 }}>
              <div className="panel-heading">
                <h2>Review decision</h2>
                <p>Approve marks this document reviewed and fills in the cover page’s plan dates if they are blank. Everything else is placed with Add.</p>
              </div>
              {!rejecting ? (
                <div className="doc-item-actions">
                  <button className="button primary" onClick={approve} disabled={acting}>
                    <CheckCircle2 size={16} /> {acting ? "Approving…" : "Approve extraction"}
                  </button>
                  <button id={REJECT_ID} className="button danger" onClick={() => setRejecting(true)} disabled={acting}>
                    <XCircle size={16} /> Reject
                  </button>
                </div>
              ) : (
                <OrderForm
                  className="doc-form"
                  label="Reject this document"
                  busy={acting}
                  unsaved={rejectReason.trim() !== ""}
                  onSubmit={() => void reject()}
                  onClose={closeReject}
                >
                  <label>
                    Rejection reason (the uploader will see this)
                    <textarea
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      rows={3}
                      placeholder="What should the uploader fix and resubmit?"
                    />
                  </label>
                  {rejectError && (
                    <div className="doc-error" role="alert">
                      <AlertTriangle size={16} />
                      <span>{rejectError}</span>
                    </div>
                  )}
                  <div className="doc-item-actions">
                    <button type="submit" className="button danger" disabled={acting || !rejectReason.trim()}>
                      {acting ? "Rejecting…" : "Confirm rejection"}
                    </button>
                    <button type="button" className="button" onClick={closeReject} disabled={acting}>
                      Cancel
                    </button>
                  </div>
                </OrderForm>
              )}
            </section>
          )}
          {extraction.documentType === "pcsp" && (addedCount > 0 || canConfigureIspData(session!)) && (
            <IspConfigurationWorkspace
              uploadId={extraction.uploadId}
              version={configVersion}
              onChanged={() => setPublishVersion((v) => v + 1)}
            />
          )}
          <ComplyrerRecordMark documentId={extraction.uploadId} generatedAt={extraction.createdAt} />
        </>
      )}

      {extractionPending && (
        <section className="panel">
          <Empty
            title="Extraction in progress"
            text="The document is still being processed. This page will show the proposed items automatically when extraction finishes."
          />
          <div className="doc-item-actions">
            <button
              className="button"
              onClick={() => uploadId && loadExtraction(uploadId)}
            >
              Check again
            </button>
          </div>
        </section>
      )}
      {!loading && uploadId && !extraction && !error && !extractionPending && (
        <section className="panel">
          <Empty title="Not found" text="That upload could not be loaded. It may have been removed." />
        </section>
      )}
    </div>
  );
}

function AddItemForm({
  uploadId,
  onAdded,
  onCancel,
  kind,
  setKind,
  category,
  setCategory,
  title,
  setTitle,
  detail,
  setDetail,
  dueDate,
  setDueDate,
}: {
  uploadId: string;
  onAdded: (item: TrackableItem) => void;
  onCancel: () => void;
  kind: TrackableItemKind;
  setKind: (k: TrackableItemKind) => void;
  category: PhysicianOrderCategory;
  setCategory: (c: PhysicianOrderCategory) => void;
  title: string;
  setTitle: (v: string) => void;
  detail: string;
  setDetail: (v: string) => void;
  dueDate: string;
  setDueDate: (v: string) => void;
}) {
  const { api } = useData();
  const docs = useMemo(() => getDocumentsApi(api), [api]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    if (!title.trim()) {
      setError("Give the item a title.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const item = await docs.addTrackableItem(uploadId, {
        kind,
        title: title.trim(),
        detail: detail.trim(),
        dueDate: dueDate || null,
        category: kind === "physician_order" ? category : undefined,
      });
      onAdded(item);
    } catch (err) {
      setError((err as Error).message ?? "Could not add the item.");
    } finally {
      setSaving(false);
    }
  }

  return (
    // Closing keeps what was typed (the page holds it), so Escape does not ask.
    <OrderForm
      className="doc-form doc-form-ruled"
      label="Add an item"
      busy={saving}
      onSubmit={() => void add()}
      onClose={onCancel}
    >
      <label>
        Kind
        <select value={kind} onChange={(e) => setKind(e.target.value as TrackableItemKind)}>
          {(Object.keys(TRACKABLE_ITEM_KIND_LABELS) as TrackableItemKind[]).map((k) => (
            <option key={k} value={k}>{TRACKABLE_ITEM_KIND_LABELS[k]}</option>
          ))}
        </select>
      </label>
      {kind === "physician_order" && (
        <label>
          Order type
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as PhysicianOrderCategory)}
          >
            {PHYSICIAN_ORDER_CATEGORIES.map((c) => (
              <option key={c} value={c}>{PHYSICIAN_ORDER_CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Detail
        <textarea value={detail} onChange={(e) => setDetail(e.target.value)} rows={3} />
      </label>
      <label>
        Due date
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </label>
      {error && (
        <div className="doc-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}
      <div className="doc-item-actions">
        <button type="submit" className="button primary small" disabled={saving}>
          {saving ? "Adding…" : "Add item"}
        </button>
        <button type="button" className="button small" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </OrderForm>
  );
}
