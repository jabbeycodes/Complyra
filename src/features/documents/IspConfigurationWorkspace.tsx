/**
 * ISP workflow P1 — Step 2 of the PCSP review: "Set up ISP data &
 * assignments", a per-Individual configuration workspace.
 *
 * What it shows:
 *   - ISP Data tasks (built in P1): the DRAFT configuration that accepted
 *     outcomes / protocols / behavior supports / recurring orders were
 *     distributed into. Whoever holds isp.configure (PM by default, or a
 *     per-person grant) edits it freely — add / remove tasks, change the
 *     scoring scale, frequency, target, scheduled checks — then publishes.
 *   - Publish → staff acknowledge before data entry unlocks (enforced by the
 *     database); the readiness view lists who acknowledged and who blocks.
 *   - Equipment / Delegations needed / Training needed / Assignments are
 *     phase 2 / 3 destinations. They show as pending those phases — never
 *     as manual steps.
 *
 * T135 — revisions without side effects, and a way back:
 *   - Opening a PUBLISHED configuration for editing (startRevision, the
 *     chart's "Edit ISP data") creates nothing. The draft revision begins at
 *     the first save, through startIspConfigurationRevision (one step that
 *     creates the revision and applies the edit).
 *   - The status reads Published whenever a published version exists; an
 *     open revision is a secondary "Draft revision in progress" state.
 *   - Any draft can be discarded (isp.configure): confirmation + a required
 *     reason, recorded and logged, published version untouched — the same
 *     placement and wording as the T94 medication-draft discard.
 *
 * Data-critical surface: solid Paper panels, no glass.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Plus, Send, Trash2 } from "lucide-react";
import { Badge } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import OrderForm, { useReturnFocus } from "../medicationOrders/OrderForm";
import { useData } from "../../data/DataProvider";
import { planForReadiness } from "../../data/planStaff";
import {
  ISP_FREQUENCY_LABELS,
  ISP_SCALE_KEYS,
  ISP_SCALES,
  ISP_SECTION_LABELS,
  ISP_TASK_FREQUENCIES,
  ISP_TASK_SECTIONS,
  configurationStatusLabel,
  revisionInProgress,
  type ConfigTaskInput,
  type IspConfigurationView,
  type IspScaleKey,
  type IspTaskSection,
} from "../../data/ispConfiguration";
import { canConfigureIspData } from "../../data/permissions";
import IspReadinessPanel from "./IspReadinessPanel";

/** P2 / P3 sections: shown with their distribution status, never as manual work. */
const LATER_SECTIONS: { title: string; phase: string }[] = [
  { title: "Equipment", phase: "Adaptive equipment goes to the house register in ISP phase 2." },
  { title: "Delegations needed", phase: "Delegation needs go to the nurse queue in ISP phase 3." },
  { title: "Training needed", phase: "Training needs go to the training system in ISP phase 3." },
  { title: "Assignments", phase: "One-click house assignment arrives in ISP phase 3." },
];

/** A task row in the editor (ConfigTaskInput plus a stable React key). */
interface DraftTask extends ConfigTaskInput {
  key: string;
}

function scaleKeyFor(view: IspConfigurationView, methodId: string | null | undefined): IspScaleKey {
  const method =
    view.scoringMethods.find((m) => m.id === methodId) ??
    view.scoringMethods.find((m) => m.id === view.program.scoringMethodId);
  return method?.scaleKey ?? "yes_no_refused";
}

function toDrafts(view: IspConfigurationView): DraftTask[] {
  return [...view.program.tasks]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((task) => ({
      key: task.id,
      id: task.id,
      section: task.section ?? "outcome",
      groupTitle: task.groupTitle ?? "",
      title: task.title,
      instructions: task.instructions,
      scaleKey: scaleKeyFor(view, task.scoringMethodId),
      frequency: task.frequency ?? "per_shift",
      measureTarget: task.measureTarget ?? "",
      checkSchedule: task.checkSchedule ?? "",
      sourceItemId: task.sourceItemId ?? null,
    }));
}

export default function IspConfigurationWorkspace({
  uploadId,
  version,
  title = "Step 2 · Set up ISP data & assignments",
  onChanged,
  startRevision = false,
  onDiscarded,
}: {
  uploadId: string;
  /** Bumped by the review step after an Add / undo, so this reloads. */
  version: number;
  /** Heading; the chart entry (T134) drops the review page's "Step 2". */
  title?: string;
  /** Called after a save / publish lands, so a host list can refresh. */
  onChanged?: () => void;
  /**
   * T135: opened through "Edit ISP data" on a published configuration. The
   * published version becomes editable here; nothing is created until the
   * first save starts the draft revision.
   */
  startRevision?: boolean;
  /** T135: called after a draft is discarded (the host closes / refreshes). */
  onDiscarded?: (message: string) => void;
}) {
  const { api, session, workspace } = useData();
  const canConfigure = Boolean(session && canConfigureIspData(session));
  const [view, setView] = useState<IspConfigurationView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tasks, setTasks] = useState<DraftTask[]>([]);
  const [name, setName] = useState("");
  const [effectiveOn, setEffectiveOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // T135: editing a published version before its revision exists.
  const [revising, setRevising] = useState(startRevision);
  const [discarding, setDiscarding] = useState(false);
  const [discardReason, setDiscardReason] = useState("");
  const returnFocus = useReturnFocus(busy);

  function closeDiscard() {
    // Once discarded there is no Discard button: the heading stands in.
    returnFocus("isp-config-discard", "isp-config-heading");
    setDiscarding(false);
    setDiscardReason("");
  }

  const load = useCallback(async () => {
    setError("");
    try {
      const next = await api.getIspConfiguration(uploadId);
      setView(next);
      if (next) {
        setTasks(toDrafts(next));
        setName(next.program.name);
        setEffectiveOn(next.program.effectiveOn);
        setExpiresOn(next.program.expiresOn);
      }
      setDirty(false);
    } catch (err) {
      setError((err as Error).message ?? "Could not load the ISP data configuration.");
    } finally {
      setLoaded(true);
    }
  }, [api, uploadId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  // An unsaved edit of a published version (no revision exists yet).
  const pendingRevision = Boolean(revising && view && !view.isDraft && view.published && canConfigure);
  const editable = Boolean(view && canConfigure && (view.isDraft || pendingRevision));
  const grouped = useMemo(
    () =>
      ISP_TASK_SECTIONS.map((section) => ({
        section,
        tasks: tasks.filter((t) => t.section === section),
      })),
    [tasks],
  );

  function patchTask(key: string, patch: Partial<DraftTask>) {
    setTasks((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
    setDirty(true);
  }

  function removeTask(key: string) {
    setTasks((prev) => prev.filter((t) => t.key !== key));
    setDirty(true);
  }

  function addTask(section: IspTaskSection) {
    setTasks((prev) => [
      ...prev,
      {
        key: `new-${crypto.randomUUID()}`,
        section,
        groupTitle: "",
        title: "",
        instructions: "",
        scaleKey: section === "outcome" ? "independence" : "yes_no_refused",
        frequency: "per_shift",
        measureTarget: "",
        checkSchedule: "",
        sourceItemId: null,
      },
    ]);
    setDirty(true);
  }

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setRevising(false);
      await load();
      setNotice(done);
      onChanged?.();
    } catch (err) {
      setError((err as Error).message ?? "That did not save.");
    } finally {
      setBusy(false);
    }
  }

  function editedTasks() {
    return tasks.filter((t) => t.title.trim()).map(({ key: _key, ...task }) => task);
  }

  /** T135: the first save of a published version's edit starts the revision. */
  async function beginRevision(): Promise<string> {
    return api.startIspConfigurationRevision(uploadId, { name, effectiveOn, expiresOn, tasks: editedTasks() });
  }

  async function saveAll() {
    if (!view) return;
    if (pendingRevision) {
      await act(async () => {
        await beginRevision();
      }, "Draft revision saved. Staff keep the published version until you publish.");
      return;
    }
    const programId = view.program.id;
    await act(async () => {
      await api.updateIspConfiguration(programId, { name, effectiveOn, expiresOn });
      await api.saveIspConfigurationTasks(programId, editedTasks());
    }, view.published
      ? "Draft revision saved. Staff keep the published version until you publish."
      : "Draft saved. Staff still see nothing until you publish.");
  }

  async function publish() {
    if (!view) return;
    const ok = await confirmDialog({
      title: "Publish this ISP data to staff?",
      body: "Staff assigned to this Individual must acknowledge the plan and tasks before they can enter data. Accepting a new item later opens a new draft revision.",
      confirmLabel: "Publish",
    });
    if (!ok) return;
    const programId = view.program.id;
    const revisionFirst = pendingRevision;
    await act(async () => {
      if (revisionFirst) {
        await api.publishIspConfiguration(await beginRevision());
        return;
      }
      if (dirty) {
        await api.updateIspConfiguration(programId, { name, effectiveOn, expiresOn });
        await api.saveIspConfigurationTasks(programId, editedTasks());
      }
      await api.publishIspConfiguration(programId);
    }, "Published. Staff acknowledge it before their data entry opens.");
  }

  /** T135: leave an unsaved edit of a published version — nothing was created. */
  async function cancelRevision() {
    setRevising(false);
    await load();
  }

  async function discard() {
    if (!view?.isDraft) return;
    const programId = view.program.id;
    const wasRevision = view.published !== null;
    const done = wasRevision
      ? "Draft revision discarded. Staff keep the published version."
      : "Draft discarded. Nothing was published to staff.";
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.discardIspConfigurationDraft(programId, discardReason);
      closeDiscard();
      setRevising(false);
      await load();
      setNotice(done);
      onChanged?.();
      onDiscarded?.(done);
    } catch (err) {
      setError((err as Error).message ?? "Could not discard the draft.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel isp-config" style={{ marginTop: 16 }} aria-labelledby="isp-config-heading">
      <div className="panel-heading">
        <h2 id="isp-config-heading" tabIndex={-1}>{title}</h2>
        <p>
          The draft ISP data staff will write notes against. Edit anything, then publish.
        </p>
      </div>

      {error && (
        <div className="doc-error" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <p className="isp-config-notice" role="status">
          <CheckCircle2 size={16} aria-hidden /> {notice}
        </p>
      )}

      {loaded && !view && !error && (
        <p className="doc-hint isp-config-pad">
          Nothing is in the ISP data yet. Tap Add on an outcome, protocol, behavior support or
          recurring order in step 1 and it lands here as a draft.
        </p>
      )}

      {view && (
        <>
          <div className="isp-config-status isp-config-pad">
            {view.published ? (
              <span className="isp-config-state" data-state="published">
                <CheckCircle2 size={16} aria-hidden /> Published
              </span>
            ) : (
              <span className="isp-config-state" data-state="draft">
                <Clock3 size={16} aria-hidden /> Draft — not visible to staff
              </span>
            )}
            <Badge status={configurationStatusLabel(view)} />
            {revisionInProgress(view) && (
              <span className="isp-config-state" data-state="draft" data-testid="isp-revision-indicator">
                <Clock3 size={16} aria-hidden /> Draft revision in progress — staff keep the published version
              </span>
            )}
          </div>
          {pendingRevision && (
            <p className="doc-hint isp-config-pad">
              Editing the published ISP data. Nothing changes until you save: your first save starts a draft
              revision, and staff keep the published version until you publish it.
            </p>
          )}

          <div className="isp-config-meta isp-config-pad">
            <label>
              Configuration name
              <input
                value={name}
                disabled={!editable || busy}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label>
              Effective
              <input
                type="date"
                value={effectiveOn}
                disabled={!editable || busy}
                onChange={(e) => {
                  setEffectiveOn(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
            <label>
              Expires
              <input
                type="date"
                value={expiresOn}
                disabled={!editable || busy}
                onChange={(e) => {
                  setExpiresOn(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>

          <h3 className="isp-config-pad">ISP data tasks</h3>
          {grouped.map(({ section, tasks: sectionTasks }) => (
            <div key={section} className="isp-config-section">
              <div className="isp-config-section-head">
                <h4>
                  {ISP_SECTION_LABELS[section]} ({sectionTasks.length})
                </h4>
                {editable && (
                  <button type="button" className="button small" onClick={() => addTask(section)} disabled={busy}>
                    <Plus size={14} aria-hidden /> Add task
                  </button>
                )}
              </div>
              {sectionTasks.length === 0 && <p className="doc-hint">No tasks in this section.</p>}
              {sectionTasks.map((task) => (
                <TaskRow
                  key={task.key}
                  task={task}
                  editable={editable}
                  busy={busy}
                  onPatch={(patch) => patchTask(task.key, patch)}
                  onRemove={() => removeTask(task.key)}
                />
              ))}
            </div>
          ))}

          {editable && !discarding && (
            <div className="doc-item-actions isp-config-pad">
              <button type="button" className="button" onClick={() => void saveAll()} disabled={busy || !dirty}>
                {busy ? "Saving…" : view.published ? "Save draft revision" : "Save draft"}
              </button>
              <button
                type="button"
                className="button primary"
                onClick={() => void publish()}
                disabled={busy || tasks.filter((t) => t.title.trim()).length === 0 || (pendingRevision && !dirty)}
              >
                <Send size={16} aria-hidden /> Publish to staff
              </button>
              {pendingRevision && (
                <button type="button" className="button" onClick={() => void cancelRevision()} disabled={busy}>
                  Cancel editing
                </button>
              )}
              {view.isDraft && (
                <button
                  id="isp-config-discard"
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => {
                    setDiscarding(true);
                    setDiscardReason("");
                  }}
                >
                  <Trash2 size={16} aria-hidden /> Discard draft
                </button>
              )}
            </div>
          )}
          {editable && view.isDraft && discarding && (
            <OrderForm
              className="renewal-upload med-discard-confirm isp-config-pad"
              label={view.published ? "Discard the draft revision" : "Discard the draft ISP data"}
              busy={busy}
              onSubmit={() => void discard()}
              onClose={closeDiscard}
            >
              <p className="med-discard-question">
                <Trash2 size={16} aria-hidden="true" />
                <span>
                  {view.published
                    ? "Discard this draft revision? Staff keep the published version — nothing they see changes. "
                    : "Discard this draft ISP data? Staff never saw it, and you can set it up again from the PCSP. "}
                  The discard is recorded in the Activity log.
                </span>
              </p>
              <label>
                Reason
                <input
                  value={discardReason}
                  required
                  onChange={(e) => setDiscardReason(e.target.value)}
                  placeholder="e.g. Opened by mistake"
                />
              </label>
              <div className="chart-actions">
                <button className="button primary" type="submit" disabled={busy || !discardReason.trim()}>
                  Confirm discard
                </button>
                <button
                  className="button"
                  type="button"
                  onClick={closeDiscard}
                >
                  Keep draft
                </button>
              </div>
            </OrderForm>
          )}
          {view.isDraft && !canConfigure && (
            <p className="doc-hint isp-config-pad">
              Editing and publishing ISP data needs the &quot;Edit and publish ISP data&quot; permission.
            </p>
          )}

          {/* T135: readiness follows the live published version, also while a revision is open. */}
          {(view.published || !view.isDraft) && (
            <IspReadinessPanel
              api={api}
              programId={view.published?.id ?? view.program.id}
              version={version}
              planSignatures={planForReadiness(workspace, view.program.individualId)}
            />
          )}
        </>
      )}

      <div className="isp-config-later isp-config-pad">
        {LATER_SECTIONS.map((section) => (
          <div key={section.title} className="isp-config-later-row">
            <Clock3 size={16} aria-hidden />
            <div>
              <strong>{section.title}</strong>
              <span className="doc-hint"> · Pending — {section.phase}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** What a task's link is called in each section; staff see the same word. */
const BELONGS_TO: Record<DraftTask["section"], { label: string; hint: string }> = {
  outcome: { label: "Goal or outcome", hint: "What this task works toward" },
  protocol: { label: "Protocol", hint: "The protocol this step is from" },
  behavior: { label: "Behavior", hint: "The behavior being tracked" },
  standing_order: { label: "Order", hint: "The order this task is from" },
};

function TaskRow({
  task,
  editable,
  busy,
  onPatch,
  onRemove,
}: {
  task: DraftTask;
  editable: boolean;
  busy: boolean;
  onPatch: (patch: Partial<DraftTask>) => void;
  onRemove: () => void;
}) {
  const label = task.title || "New task";
  if (!editable) {
    return (
      <div className="isp-config-task" data-readonly="true">
        <div className="isp-config-task-title">
          <strong>{task.title}</strong>
        </div>
        <p className="doc-hint">
          {task.groupTitle.trim()
            ? `${BELONGS_TO[task.section].label}: ${task.groupTitle}`
            : "No goal recorded for this task"}
        </p>
        <p className="doc-hint">
          {ISP_SCALES[task.scaleKey].name} · {ISP_FREQUENCY_LABELS[task.frequency]}
          {task.measureTarget ? ` · Target: ${task.measureTarget}` : ""}
          {task.checkSchedule ? ` · ${task.checkSchedule}` : ""}
        </p>
        {task.instructions && <p className="doc-hint">{task.instructions}</p>}
      </div>
    );
  }
  return (
    <fieldset className="isp-config-task" disabled={busy}>
      <legend className="sr-only">{label}</legend>
      <div className="isp-config-task-grid">
        <label>
          {BELONGS_TO[task.section].label}
          <input
            value={task.groupTitle}
            onChange={(e) => onPatch({ groupTitle: e.target.value })}
            placeholder={BELONGS_TO[task.section].hint}
          />
        </label>
        <label className="isp-config-span">
          Task
          <input value={task.title} onChange={(e) => onPatch({ title: e.target.value })} aria-label={`Task title: ${label}`} />
        </label>
        <label>
          Scoring scale
          <select
            value={task.scaleKey}
            onChange={(e) => onPatch({ scaleKey: e.target.value as IspScaleKey })}
            aria-label={`Scoring scale for ${label}`}
          >
            {ISP_SCALE_KEYS.map((key) => (
              <option key={key} value={key}>
                {ISP_SCALES[key].name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Frequency
          <select
            value={task.frequency}
            onChange={(e) => onPatch({ frequency: e.target.value as DraftTask["frequency"] })}
            aria-label={`Frequency for ${label}`}
          >
            {ISP_TASK_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {ISP_FREQUENCY_LABELS[f]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Target
          <input
            value={task.measureTarget}
            onChange={(e) => onPatch({ measureTarget: e.target.value })}
            placeholder="e.g. 3 times per week"
          />
        </label>
        <label>
          Scheduled checks
          <input
            value={task.checkSchedule}
            onChange={(e) => onPatch({ checkSchedule: e.target.value })}
            placeholder="e.g. every 2 hours overnight"
          />
        </label>
        <label className="isp-config-span">
          Instructions
          <textarea rows={2} value={task.instructions} onChange={(e) => onPatch({ instructions: e.target.value })} />
        </label>
      </div>
      <div className="doc-item-actions">
        <button type="button" className="button small" onClick={onRemove} aria-label={`Remove task ${label}`}>
          <Trash2 size={14} aria-hidden /> Remove task
        </button>
      </div>
    </fieldset>
  );
}
