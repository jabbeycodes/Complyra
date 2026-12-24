/** One setting: its value, when it changes, who may change it, and its history. */
import { useState } from "react";
import { Lock, LockOpen, Plus, X } from "lucide-react";
import { Modal } from "../../components";
import {
  formatRuleValue,
  validateRuleValue,
  type EffectiveRule,
  type RuleDefinition,
  type RuleLock,
  type RuleValue,
  type RuleValueRow,
} from "../../data/rules";
import { RULE_EFFECT_NOTES } from "./ruleEffects";
import type { RulesStore } from "../../data/rulesStore";
import type { PendingAgency } from "../../data/types";
import { applyToAgencies, lockOf, ruleAdvice, sameValue, upcomingChanges } from "./ruleView";

export function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function localInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nextMonth(): Date {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 1);
}

export function Choice<T extends string>({ name, legend, value, options, onChange }: {
  name: string;
  legend: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
}) {
  return (
    <fieldset className="rule-choice">
      <legend>{legend}</legend>
      <div>
        {options.map(([key, label]) => (
          <label key={key}>
            <input type="radio" name={name} value={key} checked={value === key} onChange={() => onChange(key)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ValueField({ def, value, onChange }: { def: RuleDefinition; value: RuleValue | ""; onChange: (v: RuleValue | "") => void }) {
  const [adding, setAdding] = useState("");
  const range = def.min !== undefined && def.max !== undefined ? `${def.min} to ${def.max}` : "";
  if (def.valueType === "boolean")
    return (
      <Choice name="rule-value" legend="New value" value={value ? "on" : "off"} options={[["on", "On"], ["off", "Off"]] as const} onChange={(v) => onChange(v === "on")} />
    );
  if (def.valueType === "enum")
    return (
      <Choice name="rule-value" legend="New value" value={String(value)} options={(def.allowedValues ?? []).map((v) => [v, formatRuleValue(def, v)] as const)} onChange={onChange} />
    );
  if (def.valueType === "number_list") {
    const list = Array.isArray(value) ? value : [];
    const add = () => {
      const n = Number(adding);
      if (adding.trim() === "" || !Number.isFinite(n) || list.includes(n)) return;
      // Keep the direction the setting already reads in (30, 14, 7 or 5, 8, 9).
      const base = def.platformDefault as number[];
      const down = base.length > 1 && base[0] > base[1];
      onChange([...list, n].sort((a, b) => (down ? b - a : a - b)));
      setAdding("");
    };
    return (
      <div className="rule-field">
        <span className="rule-field-label" id="rule-list-label">New value ({def.unit})</span>
        <ul className="rule-chips" aria-labelledby="rule-list-label">
          {list.map((n) => (
            <li key={n}>
              {n}
              <button type="button" aria-label={`Remove ${n}`} onClick={() => onChange(list.filter((x) => x !== n))}><X size={16} aria-hidden /></button>
            </li>
          ))}
        </ul>
        <div className="rule-add">
          <input
            aria-label="Add a number"
            type="number"
            inputMode="numeric"
            min={def.min}
            max={def.max}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          />
          <button type="button" className="button" onClick={add}><Plus size={16} aria-hidden /> Add</button>
        </div>
        {range && <small>{range} {def.unit}</small>}
      </div>
    );
  }
  if (def.valueType === "text" || def.valueType === "date")
    return (
      <label className="rule-field">
        <span className="rule-field-label">New value</span>
        <input
          type={def.valueType === "date" ? "date" : "text"}
          maxLength={def.valueType === "text" ? def.max : undefined}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        />
        {def.valueType === "date" && <small>Leave empty for not set.</small>}
      </label>
    );
  return (
    <label className="rule-field">
      <span className="rule-field-label">New value</span>
      <span className="rule-number">
        <input
          type="number"
          inputMode="decimal"
          step="any"
          min={def.min}
          max={def.max}
          value={String(value)}
          aria-describedby="rule-range"
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
        <span>{def.unit}</span>
      </span>
      <small id="rule-range">{range && `${range} ${def.unit}`}</small>
    </label>
  );
}

export function RuleEditor({
  def,
  agency,
  otherAgencies,
  effective,
  history,
  store,
  audience,
  onClose,
  onSaved,
}: {
  def: RuleDefinition;
  agency: PendingAgency;
  otherAgencies: PendingAgency[];
  effective: EffectiveRule[];
  history: RuleValueRow[];
  store: RulesStore;
  audience: "operator" | "agency";
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const rule = effective.find((e) => e.key === def.key);
  const current = rule?.value ?? def.platformDefault;
  const lock = lockOf(def, rule);
  const canChange = audience === "operator" || lock === "agency";
  const rows = history.filter((h) => h.key === def.key);
  const upcoming = upcomingChanges(def, history, new Date());

  const [value, setValue] = useState<RuleValue | "">(current);
  const [resetToDefault, setResetToDefault] = useState(false);
  const [newLock, setNewLock] = useState<RuleLock>(lock);
  const [timing, setTiming] = useState<"now" | "later">("now");
  const [when, setWhen] = useState(localInput(nextMonth()));
  const [reason, setReason] = useState("");
  const [also, setAlso] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const valueChanged = !sameValue(value, current);
  const lockChanged = newLock !== lock;
  // A reset only changes something when this agency actually holds an override.
  const hasOverride = Boolean(rule) && rule!.source !== "default";
  const clearing = resetToDefault && hasOverride;
  const dirty = valueChanged || lockChanged || clearing || reason.trim() !== "" || also.length > 0;
  const advice = value === "" ? null : ruleAdvice(def, (key) =>
    key === def.key ? value : effective.find((e) => e.key === key)?.value ?? current);
  const nameOf = (id: string) => [agency, ...otherAgencies].find((a) => a.id === id)?.name ?? "An agency";

  const close = () => {
    if (busy) return;
    if (dirty && !asking) setAsking(true);
    else onClose();
  };

  const submit = async () => {
    setError("");
    if (value === "") return setError(`Enter a value for ${def.label}.`);
    const problem = validateRuleValue(def, value);
    if (problem) return setError(problem);
    if (!valueChanged && !lockChanged && !clearing && also.length === 0) return setError("Nothing changed yet.");
    if (!reason.trim()) return setError("Add a reason for the change.");
    let effectiveFrom: string | undefined;
    if (timing === "later") {
      const at = new Date(when);
      if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) return setError("Choose a time in the future.");
      effectiveFrom = at.toISOString();
    }
    setBusy(true);
    // The other agencies may hold a different value, so they always get the one shown here.
    const base = { key: def.key, reason, effectiveFrom };
    const own = clearing
      ? await applyToAgencies(store, [agency.id], { ...base, value: null, clearValue: true, lock: lockChanged ? newLock : null })
      : valueChanged || lockChanged
        ? await applyToAgencies(store, [agency.id], { ...base, value: valueChanged ? value : null, lock: lockChanged ? newLock : null })
        : { saved: [], failed: [] };
    const rest = await applyToAgencies(store, also, resetToDefault
      ? { ...base, value: null, clearValue: true, lock: lockChanged ? newLock : null }
      : { ...base, value, lock: lockChanged ? newLock : null });
    setBusy(false);
    const saved = [...own.saved, ...rest.saved];
    const failed = [...own.failed, ...rest.failed];
    const who = saved.length === 1 ? nameOf(saved[0]) : `${saved.length} agencies`;
    if (saved.length)
      onSaved(resetToDefault
        ? effectiveFrom
          ? `${def.label} for ${who} returns to the platform default on ${fmtWhen(effectiveFrom)}.`
          : `${def.label} for ${who} now follows the platform default.`
        : effectiveFrom && (valueChanged || also.length)
          ? `${def.label} for ${who} changes on ${fmtWhen(effectiveFrom)}.`
          : `${def.label} updated for ${who}.`);
    if (failed.length === 0) return onClose();
    setAlso(failed.map((f) => f.agencyId).filter((id) => id !== agency.id));
    setError(failed.map((f) => `${nameOf(f.agencyId)}: ${f.message}`).join(" "));
  };

  const cancelScheduled = async (change: (typeof upcoming)[number]) => {
    setBusy(true);
    const { failed } = await applyToAgencies(store, [agency.id], {
      key: def.key,
      // Restore exactly what was in force before: a clear when there was no
      // override, so cancelling never pins today's default as an agency value.
      value: change.beforeClears ? null : change.before,
      clearValue: change.beforeClears || undefined,
      reason: change.clears
        ? "Cancelled the return to the platform default"
        : `Cancelled the change to ${formatRuleValue(def, change.value)}`,
      effectiveFrom: change.effectiveFrom,
    });
    setBusy(false);
    if (failed.length) return setError(failed[0].message);
    onSaved(`${def.label}: the scheduled change is cancelled.`);
  };

  return (
    <Modal title={def.label} onClose={close}>
      <div className="rule-editor">
        <p className="rule-editor-sub">
          {agency.name}
          {def.help && <> · {def.help}</>}
        </p>
        {RULE_EFFECT_NOTES[def.key] && <p className="rule-effect">{RULE_EFFECT_NOTES[def.key]}</p>}
        {def.waitsFor && <p className="rule-waits"><strong>Not in use yet</strong> · waits for {def.waitsFor}. A value saved now takes effect then.</p>}
        <dl className="rule-facts">
          <div><dt>Now</dt><dd>{formatRuleValue(def, current)}</dd></div>
          <div><dt>Platform default</dt><dd>{formatRuleValue(def, def.platformDefault)}</dd></div>
        </dl>
        {upcoming.map((u) => (
          <div className="rule-scheduled" key={u.id}>
            {u.clears
              ? <span>Returns to <strong>the platform default</strong> on {fmtWhen(u.effectiveFrom)}</span>
              : <span>Changes to <strong>{formatRuleValue(def, u.value)}</strong> on {fmtWhen(u.effectiveFrom)}</span>}
            {canChange && (
              <button type="button" className="button" disabled={busy} onClick={() => void cancelScheduled(u)}>Cancel this change</button>
            )}
          </div>
        ))}
        {!canChange && <p className="rule-locked-note"><Lock size={16} aria-hidden /> Locked. Only Complyrer can change this.</p>}
        {canChange && (
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} onChange={() => setError("")} noValidate>
            <ValueField def={def} value={value} onChange={(v) => {
              setValue(v);
              if (!sameValue(v, def.platformDefault)) setResetToDefault(false);
            }} />
            {resetToDefault ? (
              <p className="rule-effect">This setting will return to the platform default and follow it if it changes.</p>
            ) : (!sameValue(value, def.platformDefault) || hasOverride) && (
              <button type="button" className="rule-text-button" onClick={() => { setValue(def.platformDefault); setResetToDefault(true); }}>
                Use the default ({formatRuleValue(def, def.platformDefault)})
              </button>
            )}
            {advice && <p className="rule-advice" role="status">{advice}</p>}
            <Choice name="rule-timing" legend="Takes effect" value={timing} options={[["now", "Now"], ["later", "Later"]] as const} onChange={setTiming} />
            {timing === "later" && (
              <label className="rule-field">
                <span className="rule-field-label">Date and time</span>
                <input type="datetime-local" value={when} min={localInput(new Date())} onChange={(e) => setWhen(e.target.value)} />
              </label>
            )}
            {audience === "operator" && (
              <>
                <Choice name="rule-lock" legend="Who can change it" value={newLock} options={[["operator", "Only Complyrer"], ["agency", "Agency too"]] as const} onChange={setNewLock} />
                {timing === "later" && lockChanged && <small>Who can change it switches now, not on the later date.</small>}
              </>
            )}
            {otherAgencies.length > 0 && (
              <details className="rule-also" open={also.length > 0 || undefined}>
                <summary>Also apply to other agencies{also.length > 0 ? ` (${also.length})` : ""}</summary>
                <label className="rule-check">
                  <input type="checkbox" checked={also.length === otherAgencies.length} onChange={(e) => setAlso(e.target.checked ? otherAgencies.map((a) => a.id) : [])} />
                  <span>All agencies</span>
                </label>
                {otherAgencies.map((a) => (
                  <label className="rule-check" key={a.id}>
                    <input type="checkbox" checked={also.includes(a.id)} onChange={(e) => setAlso(e.target.checked ? [...also, a.id] : also.filter((id) => id !== a.id))} />
                    <span>{a.name} <small>{a.agencyCode}</small></span>
                  </label>
                ))}
              </details>
            )}
            <label className="rule-field">
              <span className="rule-field-label">Reason</span>
              <textarea rows={2} value={reason} placeholder="e.g. Agency contract allows 45 hours" onChange={(e) => setReason(e.target.value)} />
            </label>
            {asking ? (
              <div className="rule-actions" role="alert">
                <span>Discard your changes?</span>
                <button className="button" type="button" onClick={() => setAsking(false)}>Keep editing</button>
                <button className="button danger" type="button" onClick={onClose}>Discard</button>
              </div>
            ) : (
              <div className="rule-actions">
                {error && <p className="inline-error" role="alert">{error}</p>}
                <button className="button" type="button" onClick={close}>Cancel</button>
                <button className="button primary" type="submit" disabled={busy}>
                  {busy ? "Saving…" : also.length ? `Save to ${also.length + (valueChanged || lockChanged ? 1 : 0)} ${also.length + (valueChanged || lockChanged ? 1 : 0) === 1 ? "agency" : "agencies"}` : "Save"}
                </button>
              </div>
            )}
          </form>
        )}
        <section className="rule-history" aria-label="History">
          <h3>History</h3>
          {rows.length === 0 ? <p>No changes yet.</p> : (
            <ol>
              {rows.map((h) => (
                <li key={h.id}>
                  <strong>{historyText(def, h)}</strong>
                  <span>“{h.reason}”</span>
                  <small>
                    {h.setByName || "Someone"}{h.setAsOperator ? " (Complyrer)" : ""} · {fmtWhen(h.createdAt)}
                    {Date.parse(h.effectiveFrom) - Date.parse(h.createdAt) > 60_000 ? ` · takes effect ${fmtWhen(h.effectiveFrom)}` : ""}
                  </small>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Modal>
  );
}

export function historyText(def: RuleDefinition, h: RuleValueRow): string {
  const parts = [];
  if (h.clearsValue) parts.push("Returned to the platform default");
  else if (h.value !== null) parts.push(`Set to ${formatRuleValue(def, h.value)}`);
  if (h.lock) parts.push(h.lock === "operator" ? "Locked to Complyrer" : "Opened to the agency");
  return parts.join(" · ");
}

export function LockLabel({ lock }: { lock: RuleLock }) {
  return lock === "operator" ? (
    <span className="rule-lock"><Lock size={14} aria-hidden /> Only Complyrer</span>
  ) : (
    <span className="rule-lock"><LockOpen size={14} aria-hidden /> Agency can change</span>
  );
}
