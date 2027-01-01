import { useCallback, useEffect, useRef, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { useData } from "../../data/DataProvider";
import {
  canViewBehavior,
  targetBehaviorList,
  type BehaviorPlan,
} from "../../data/behavior";

const EMPTY_DRAFT = { targetBehaviors: "", interventions: "", crisisSteps: "" };
type PlanDraft = typeof EMPTY_DRAFT;

/**
 * Behavior supports on the Individual chart: the current behavior plan
 * (target behaviors, interventions, crisis steps). Auditors read; only
 * plan owners edit.
 *
 * D69 (2026-12-18): the behavior data log — entry form, history list,
 * rolling 30-day summary, corrections and the printable log — was removed
 * from this card. Only the plan remains.
 */
export default function BehaviorSection({
  individualId,
}: {
  individualId: string;
}) {
  const { api, session } = useData();
  const [plan, setPlan] = useState<BehaviorPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [planDraft, setPlanDraft] = useState(EMPTY_DRAFT);
  const visible = canViewBehavior(session);
  const canPlan = session?.permissions["behavior.plan"] === true;

  const reads = useNewestRead();
  const form = useRef({ open: false, draft: planDraft, saved: EMPTY_DRAFT as PlanDraft });
  form.current.open = canPlan && (editingPlan || !plan);
  form.current.draft = planDraft;

  /** `quiet`: another tab saved. An open form keeps the fields typed in; the rest follow. */
  const load = useCallback(async (quiet = false) => {
    if (!visible) return;
    const newest = reads.start();
    try {
      const nextPlan = await api.getBehaviorPlan(individualId);
      if (!newest()) return;
      setPlan(nextPlan);
      if (nextPlan) {
        const { open, draft, saved } = form.current;
        const keep = (field: keyof PlanDraft) => quiet && open && draft[field] !== saved[field];
        const next: PlanDraft = {
          targetBehaviors: nextPlan.targetBehaviors,
          interventions: nextPlan.interventions,
          crisisSteps: nextPlan.crisisSteps,
        };
        const shown: PlanDraft = {
          targetBehaviors: keep("targetBehaviors") ? draft.targetBehaviors : next.targetBehaviors,
          interventions: keep("interventions") ? draft.interventions : next.interventions,
          crisisSteps: keep("crisisSteps") ? draft.crisisSteps : next.crisisSteps,
        };
        // A first plan being written stays a form when a plan arrives.
        if (keep("targetBehaviors") || keep("interventions") || keep("crisisSteps")) setEditingPlan(true);
        setPlanDraft(shown);
        // Both at once: the next read may come before this one is drawn, and
        // fields it has not drawn yet would look typed in.
        form.current.draft = shown;
        form.current.saved = next;
      }
    } catch (err) {
      if (quiet || !newest()) return;
      setError(err instanceof Error ? err.message : "Could not load behavior supports.");
    }
    setLoaded(true);
  }, [api, individualId, visible, reads]);

  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads]);
  useOnSavedElsewhere((kind) => {
    if (kind === "behavior") void load(true);
  });

  if (!visible) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="chart-widget behavior-widget" aria-labelledby="behavior-heading">
      <h2 id="behavior-heading">Behavior supports</h2>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!loaded ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {plan && !editingPlan ? (
            <div className="behavior-plan-view">
              <h3>Behavior plan</h3>
              <p>
                <strong>Watch for:</strong>
              </p>
              <ul>
                {targetBehaviorList(plan).map((behavior) => (
                  <li key={behavior}>{behavior}</li>
                ))}
              </ul>
              <p>
                <strong>What helps:</strong> {plan.interventions}
              </p>
              <p>
                <strong>Crisis steps:</strong> {plan.crisisSteps}
              </p>
              {canPlan && (
                <button
                  type="button"
                  className="button"
                  onClick={() => setEditingPlan(true)}
                >
                  Edit plan
                </button>
              )}
            </div>
          ) : canPlan ? (
            <form
              className="behavior-plan-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api.saveBehaviorPlan(individualId, planDraft);
                  setEditingPlan(false);
                });
              }}
            >
              <h3>{plan ? "Edit behavior plan" : "Add behavior plan"}</h3>
              <label>
                Target behaviors (one per line)
                <textarea
                  value={planDraft.targetBehaviors}
                  onChange={(e) =>
                    setPlanDraft({ ...planDraft, targetBehaviors: e.target.value })
                  }
                  rows={3}
                  required
                />
              </label>
              <label>
                Interventions that help
                <textarea
                  value={planDraft.interventions}
                  onChange={(e) =>
                    setPlanDraft({ ...planDraft, interventions: e.target.value })
                  }
                  rows={3}
                  required
                />
              </label>
              <label>
                Crisis steps
                <textarea
                  value={planDraft.crisisSteps}
                  onChange={(e) =>
                    setPlanDraft({ ...planDraft, crisisSteps: e.target.value })
                  }
                  rows={3}
                  required
                />
              </label>
              <div className="form-actions">
                <button type="submit" className="button primary" disabled={busy}>
                  Save plan
                </button>
                {plan && (
                  <button
                    type="button"
                    className="button ghost"
                    onClick={() => setEditingPlan(false)}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : (
            <p className="muted">No behavior plan has been added yet.</p>
          )}
        </>
      )}
    </section>
  );
}
