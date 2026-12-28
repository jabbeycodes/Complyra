import { useCallback, useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import {
  canViewBehavior,
  targetBehaviorList,
  type BehaviorPlan,
} from "../../data/behavior";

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
  const [planDraft, setPlanDraft] = useState({
    targetBehaviors: "",
    interventions: "",
    crisisSteps: "",
  });
  const visible = canViewBehavior(session);
  const canPlan = session?.permissions["behavior.plan"] === true;

  const load = useCallback(async () => {
    if (!visible) return;
    try {
      const nextPlan = await api.getBehaviorPlan(individualId);
      setPlan(nextPlan);
      if (nextPlan) {
        setPlanDraft({
          targetBehaviors: nextPlan.targetBehaviors,
          interventions: nextPlan.interventions,
          crisisSteps: nextPlan.crisisSteps,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load behavior supports.");
    } finally {
      setLoaded(true);
    }
  }, [api, individualId, visible]);

  useEffect(() => {
    void load();
  }, [load]);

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
