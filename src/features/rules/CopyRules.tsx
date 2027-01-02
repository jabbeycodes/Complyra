/** Bring another agency's settings here: compare, choose, give one reason. */
import { useEffect, useState } from "react";
import { Modal } from "../../components";
import { formatRuleValue, type EffectiveRule } from "../../data/rules";
import type { RulesStore } from "../../data/rulesStore";
import type { PendingAgency } from "../../data/types";
import { applyToAgencies, diffRules } from "./ruleView";

const LOCK = { operator: "Only Complyrer", agency: "Agency can change" };

export function CopyRules({ agency, sources, effective, store, onClose, onSaved }: {
  agency: PendingAgency;
  sources: PendingAgency[];
  effective: EffectiveRule[];
  store: RulesStore;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [sourceId, setSourceId] = useState("");
  const [source, setSource] = useState<EffectiveRule[] | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sourceId) return;
    let live = true;
    setSource(null);
    setError("");
    store.effectiveRules(sourceId).then(
      (rules) => live && setSource(rules),
      (err) => live && setError(err instanceof Error ? err.message : "Could not load that agency's settings."),
    );
    return () => { live = false; };
  }, [sourceId, store]);

  const diff = source ? diffRules(source, effective) : [];
  const chosen = diff.filter((d) => !skip.includes(d.def.key));

  const submit = async () => {
    setError("");
    if (chosen.length === 0) return setError("Choose at least one setting.");
    if (!reason.trim()) return setError("Add a reason for the change.");
    setBusy(true);
    const problems: string[] = [];
    let saved = 0;
    for (const d of chosen) {
      const result = await applyToAgencies(store, [agency.id], {
        key: d.def.key,
        // Copying "follows the platform default" clears this agency's
        // override; writing the default as a value would pin it.
        value: d.valueDiffers && d.from.source !== "default" ? d.from.value : null,
        clearValue: d.valueDiffers && d.from.source === "default" ? true : undefined,
        lock: d.lockDiffers ? d.from.lock : null,
        reason,
      });
      saved += result.saved.length;
      problems.push(...result.failed.map((f) => `${d.def.label}: ${f.message}`));
    }
    setBusy(false);
    if (saved) onSaved(`${saved} ${saved === 1 ? "setting" : "settings"} copied to ${agency.name}.`);
    if (problems.length) setError(problems.join(" "));
    else onClose();
  };

  return (
    <Modal title={`Copy settings to ${agency.name}`} onClose={() => !busy && onClose()}>
      <form className="rule-editor" noValidate onChange={() => setError("")} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="rule-field">
          <span className="rule-field-label">Copy from</span>
          <select value={sourceId} onChange={(e) => { setSourceId(e.target.value); setSkip([]); }}>
            <option value="">Choose an agency</option>
            {sources.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.agencyCode}</option>)}
          </select>
        </label>
        {sourceId && !source && !error && <p role="status">Comparing settings…</p>}
        {source && diff.length === 0 && <p role="status">Both agencies already have the same settings.</p>}
        {diff.length > 0 && (
          <>
            <fieldset className="rule-diff">
              <legend>{diff.length} {diff.length === 1 ? "setting differs" : "settings differ"}</legend>
              {diff.map((d) => (
                <label className="rule-check" key={d.def.key}>
                  <input
                    type="checkbox"
                    checked={!skip.includes(d.def.key)}
                    onChange={(e) => setSkip(e.target.checked ? skip.filter((k) => k !== d.def.key) : [...skip, d.def.key])}
                  />
                  <span>
                    <strong>{d.def.label}</strong>
                    {d.valueDiffers && <small>{formatRuleValue(d.def, d.to.value)} → {formatRuleValue(d.def, d.from.value)}</small>}
                    {d.lockDiffers && <small>{LOCK[d.to.lock]} → {LOCK[d.from.lock]}</small>}
                  </span>
                </label>
              ))}
            </fieldset>
            <p>Copied settings take effect now. Scheduled changes are not copied.</p>
            <label className="rule-field">
              <span className="rule-field-label">Reason</span>
              <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          </>
        )}
        <div className="rule-actions">
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          {diff.length > 0 && (
            <button className="button primary" type="submit" disabled={busy}>
              {busy ? "Copying…" : `Copy ${chosen.length} ${chosen.length === 1 ? "setting" : "settings"}`}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
