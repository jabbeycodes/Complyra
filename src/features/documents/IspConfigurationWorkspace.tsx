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
 * Data-critical surface: solid Paper panels, no glass.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Plus, Send, Trash2 } from "lucide-react";
import { Badge } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import { useData } from "../../data/DataProvider";
import {
  ISP_FREQUENCY_LABELS,
  ISP_SCALE_KEYS,
  ISP_SCALES,
  ISP_SECTION_LABELS,
  ISP_TASK_FREQUENCIES,
  ISP_TASK_SECTIONS,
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
}: {
  uploadId: string;
  /** Bumped by the review step after an Add / undo, so this reloads. */
  version: number;
  /** Heading; the chart entry (T134) drops the review page's "Step 2". */
  title?: string;
  /** Called after a save / publish lands, so a host list can refresh. */
  onChanged?: () => void;
}) {
  const { api, session } = useData();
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

  const editable = Boolean(view?.isDraft && canConfigure);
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
      await load();
      setNotice(done);
      onChanged?.();
    } catch (err) {
      setError((err as Error).message ?? "That did not save.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAll() {
    if (!view) return;
    const programId = view.program.id;
    await act(async () => {
      await api.updateIspConfiguration(programId, { name, effectiveOn, expiresOn });
      await api.saveIspConfigurationTasks(
        programId,
        tasks.filter((t) => t.title.trim()).map(({ key: _key, ...task }) => task),
      );
    }, "Draft saved. Staff still see nothing until you publish.");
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
    await act(async () => {
      if (dirty) {
        await api.updateIspConfiguration(programId, { name, effectiveOn, expiresOn });
        await api.saveIspConfigurationTasks(
          programId,
          tasks.filter((t) => t.title.trim()).map(({ key: _key, ...task }) => task),
        );
      }
      await api.publishIspConfiguration(programId);
    }, "Published. Staff acknowledge it before their data entry opens.");
  }

  return (
    <section className="panel isp-config" style={{ marginTop: 16 }} aria-labelledby="isp-config-heading">
      <div className="panel-heading">
        <h2 id="isp-config-heading">{title}</h2>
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
            {view.isDraft ? (
              <span className="isp-config-state" data-state="draft">
                <Clock3 size={16} aria-hidden /> Draft — not visible to staff
              </span>
            ) : (
              <span className="isp-config-state" data-state="published">
                <CheckCircle2 size={16} aria-hidden /> Published
              </span>
            )}
            <Badge status={view.isDraft ? "Draft" : "Published"} />
          </div>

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

          {editable && (
            <div className="doc-item-actions isp-config-pad">
              <button type="button" className="button" onClick={() => void saveAll()} disabled={busy || !dirty}>
                {busy ? "Saving…" : "Save draft"}
              </button>
              <button
                type="button"
                className="button primary"
                onClick={() => void publish()}
                disabled={busy || tasks.filter((t) => t.title.trim()).length === 0}
              >
                <Send size={16} aria-hidden /> Publish to staff
              </button>
            </div>
          )}
          {view.isDraft && !canConfigure && (
            <p className="doc-hint isp-config-pad">
              Editing and publishing ISP data needs the &quot;Edit and publish ISP data&quot; permission.
            </p>
          )}

          {!view.isDraft && <IspReadinessPanel api={api} programId={view.program.id} version={version} />}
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
          {task.groupTitle && <span className="doc-hint">{task.groupTitle} · </span>}
          <strong>{task.title}</strong>
        </div>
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
          Belongs to
          <input
            value={task.groupTitle}
            onChange={(e) => onPatch({ groupTitle: e.target.value })}
            placeholder="Outcome, protocol or behavior"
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
