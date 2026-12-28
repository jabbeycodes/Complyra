/** Event deadlines for an agency administrator: four severities by three deadlines. */
import { Fragment, useState } from "react";
import { History, RotateCcw, Save, X } from "lucide-react";
import {
  EVENT_SEVERITY_KEYS,
  RULE_BY_KEY,
  formatRuleValue,
  parseRuleInput,
  validateRuleValue,
  type EffectiveRule,
  type EventSeverityKey,
  type RuleDefinition,
  type RuleValue,
  type RuleValueRow,
} from "../../data/rules";
import type { RulesStore } from "../../data/rulesStore";
import { fmtWhen } from "./RuleEditor";
import { rulesToSave } from "./ruleView";

function localDateTimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EVENT_STEPS = [
  { suffix: "approve_hours", label: "Approve" },
  { suffix: "followup_hours", label: "Start follow-up" },
  { suffix: "close_days", label: "Close" },
] as const;

/** Four severities by three deadlines, changed one severity at a time. */
export function EventDeadlineGrid({
  agencyId,
  agencyName,
  effective,
  history,
  store,
  onSaved,
  onChanged,
}: {
  agencyId: string;
  agencyName: string;
  effective: EffectiveRule[];
  history: RuleValueRow[];
  store: RulesStore;
  onSaved?: (message: string) => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<EventSeverityKey | null>(null);
  const [showHistory, setShowHistory] = useState<EventSeverityKey | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  // True for a deadline "Use defaults" put back; typing in it makes it a value again.
  const [resets, setResets] = useState<boolean[]>([]);
  const [reason, setReason] = useState("");
  const [when, setWhen] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const defsFor = (severity: EventSeverityKey) =>
    EVENT_STEPS.map((step) => RULE_BY_KEY.get(`events.${severity}_${step.suffix}`) as RuleDefinition);
  const currentOf = (d: RuleDefinition) => effective.find((e) => e.key === d.key);
  const valueOf = (d: RuleDefinition) => currentOf(d)?.value ?? d.platformDefault;

  const save = async (severity: EventSeverityKey) => {
    setError("");
    const defs = defsFor(severity);
    const values = defs.map((d, i) => parseRuleInput(d, draft[i]));
    for (const [i, d] of defs.entries()) {
      const problem = values[i] === null ? `Enter a value for ${d.label}.` : validateRuleValue(d, values[i]);
      if (problem) return setError(problem);
    }
    const [approve, followUp, close] = values as number[];
    if (approve > close * 24 || followUp > close * 24) {
      return setError("Closing can't be due before approval or follow-up.");
    }
    const changes = rulesToSave(
      defs.map((def, i) => ({ def, value: values[i] as RuleValue, reset: Boolean(resets[i]) })),
      effective,
    );
    if (changes.length === 0) return setError("Nothing changed.");
    if (!reason.trim()) return setError("Add a reason for the change.");
    const at = new Date(when);
    setBusy(true);
    const saved: string[] = [];
    try {
      for (const change of changes) {
        await store.setRule({
          agencyId,
          ...change,
          reason,
          effectiveFrom: Number.isFinite(at.getTime()) ? at.toISOString() : undefined,
          lock: null,
        });
        saved.push(RULE_BY_KEY.get(change.key)!.label);
      }
      setEditing(null);
      onSaved?.(`${severityName(severity)} event deadlines updated for ${agencyName}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the deadlines.";
      setError(saved.length > 0 ? `Saved ${saved.join(", ")}. The rest was not saved: ${message}` : message);
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  return (
    <>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="table-scroll">
        <table style={{ whiteSpace: "normal" }}>
          <thead>
            <tr>
              <th>Severity</th>
              {EVENT_STEPS.map((step) => <th key={step.suffix}>{step.label}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {EVENT_SEVERITY_KEYS.map((severity) => {
              const defs = defsFor(severity);
              const keys = new Set(defs.map((d) => d.key));
              const rows = history.filter((h) => keys.has(h.key));
              const locked = defs.some((d) => (currentOf(d)?.lock ?? d.defaultLock) === "operator");
              return (
                <Fragment key={severity}>
                  <tr>
                    <td><strong>{severityName(severity)}</strong></td>
                    {defs.map((d) => (
                      <td key={d.key}>
                        <strong>{formatRuleValue(d, valueOf(d))}</strong>
                        <div className="muted">
                          {valueOf(d) === d.platformDefault
                            ? "Default"
                            : `Default ${formatRuleValue(d, d.platformDefault)}`}
                        </div>
                        {rows
                          .filter((h) => h.key === d.key && (h.value !== null || h.clearsValue) && h.effectiveFrom > new Date().toISOString())
                          .map((h) => (
                            <div className="muted" key={h.id}>
                              {h.clearsValue ? "Returns to the platform default" : `Changes to ${formatRuleValue(d, h.value)}`} on {fmtWhen(h.effectiveFrom)}
                            </div>
                          ))}
                      </td>
                    ))}
                    <td style={{ whiteSpace: "nowrap" }}>
                      {locked ? (
                        <span className="muted">Set by Complyrer</span>
                      ) : (
                        <button
                          className="button"
                          type="button"
                          aria-label={`Change ${severityName(severity)} deadlines`}
                          onClick={() => {
                            setEditing(severity);
                            setDraft(defs.map((d) => String(valueOf(d))));
                            setResets([]);
                            setReason("");
                            setWhen(localDateTimeValue(new Date()));
                            setError("");
                          }}
                        >
                          Change
                        </button>
                      )}{" "}
                      {rows.length > 0 && (
                        <button
                          className="button"
                          type="button"
                          aria-label={`History for ${severityName(severity)} deadlines`}
                          onClick={() => setShowHistory(showHistory === severity ? null : severity)}
                        >
                          <History size={14} aria-hidden /> {rows.length}
                        </button>
                      )}
                    </td>
                  </tr>
                  {editing === severity && (
                    <tr>
                      <td colSpan={5}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                          {defs.map((d, i) => (
                            <label className="form-label" key={d.key}>
                              {EVENT_STEPS[i].label} ({d.unit})
                              <input
                                id={`rule-${d.key}-value`}
                                inputMode="decimal"
                                value={draft[i]}
                                onChange={(e) => {
                                  setDraft(draft.map((v, n) => (n === i ? e.target.value : v)));
                                  setResets(defs.map((_, n) => n !== i && Boolean(resets[n])));
                                }}
                              />
                            </label>
                          ))}
                          <label className="form-label" style={{ maxWidth: "100%" }}>
                            Takes effect
                            <input style={{ maxWidth: "100%" }} id={`events-${severity}-when`} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
                          </label>
                          <label className="form-label" style={{ flex: "1 1 240px" }}>
                            Reason
                            <input id={`events-${severity}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
                          </label>
                          <button className="button" type="button" disabled={busy} onClick={() => {
                            setDraft(defs.map((d) => String(d.platformDefault)));
                            setResets(defs.map(() => true));
                          }}>
                            <RotateCcw size={14} aria-hidden /> Use defaults
                          </button>
                          <button className="button primary" type="button" disabled={busy} onClick={() => void save(severity)}>
                            <Save size={14} aria-hidden /> Save
                          </button>
                          <button className="button" type="button" onClick={() => { setEditing(null); setError(""); }}>
                            <X size={14} aria-hidden /> Cancel
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {showHistory === severity && (
                    <tr>
                      <td colSpan={5}>
                        <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>
                          {rows.map((h) => {
                            const d = RULE_BY_KEY.get(h.key);
                            if (!d) return null;
                            return (
                              <li key={h.id}>
                                {fmtWhen(h.createdAt)} · {h.setByName || "Someone"}
                                {h.setAsOperator ? " (Complyrer)" : ""}: {d.label}
                                {h.clearsValue ? " returned to the platform default" : h.value !== null ? ` set to ${formatRuleValue(d, h.value)}` : ""}
                                {h.lock ? (h.lock === "operator" ? " locked to Complyrer" : " unlocked for the agency") : ""}
                                {h.effectiveFrom > h.createdAt ? `, effective ${fmtWhen(h.effectiveFrom)}` : ""} · “{h.reason}”
                              </li>
                            );
                          })}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function severityName(severity: EventSeverityKey): string {
  return severity.charAt(0).toUpperCase() + severity.slice(1);
}
