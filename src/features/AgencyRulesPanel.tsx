/**
 * Agency rules. The Complyrer operator (Platform console) can change every
 * setting and its lock. An agency administrator (Settings) can change the
 * ones left unlocked. Changes take an effective time (now or later, never
 * backdated) and a reason; history is kept. Rules live in src/data/rules.ts
 * and the database functions in 20260926120000_rule_settings.sql.
 *
 * A rule whose feature is not built yet carries `waitsFor` in the catalog and
 * shows "Not in use yet"; every other rule is live.
 * Overtime lines drive open-shift pickups, weekly-hour flags, and
 * approaching notices. The other categories are read through
 * operatingRulesFrom (src/data/rules.ts) by both APIs (LocalApi and
 * HostedApi) and by the checks built on it: the operating-reminder
 * sweep (src/data/operatingReminders.ts, shared with the
 * sweep-operating-reminders edge function), due items, delegation
 * status, recognition, and the hub's attendance exceptions.
 */

import { Fragment, useEffect, useMemo, useState } from "react";
import { History, Lock, LockOpen, RotateCcw, Save, X } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import {
  EVENT_SEVERITY_KEYS,
  RULE_BY_KEY,
  RULE_CATALOG,
  RULE_CATEGORY_LABELS,
  formatRuleValue,
  parseRuleInput,
  validateRuleValue,
  type EffectiveRule,
  type EventSeverityKey,
  type RuleCategory,
  type RuleDefinition,
  type RuleLock,
  type RuleValue,
  type RuleValueRow,
} from "../data/rules";
import { createRulesStore, type RulesStore } from "../data/rulesStore";
import {
  RULES_ACCOUNTABILITY_OWNERSHIP,
  RULES_OVERTIME_OWNERSHIP,
} from "./ruleOwnership";
import type { PendingAgency, SessionUser } from "../data/types";

function localDateTimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

const SOURCE_LABEL: Record<EffectiveRule["source"], string> = {
  default: "Platform default",
  agency: "Set for this agency",
  site: "Set for a site",
};

function draftFrom(d: RuleDefinition, value: RuleValue): string | boolean {
  if (d.valueType === "boolean") return Boolean(value);
  return Array.isArray(value) ? value.join(", ") : String(value);
}

const RULE_GROUPS: Array<{ id: string; label: string; categories: RuleCategory[] }> = [
  { id: "events", label: "Events", categories: ["events", "filing"] },
  { id: "records", label: "Records", categories: ["documentation", "monthly", "expirations"] },
  { id: "health", label: "Medication & health", categories: ["medication", "prn", "counts", "delegations", "health"] },
  { id: "staff", label: "Staff & shifts", categories: ["coverage", "accountability", "overtime", "recognition", "onboarding"] },
  { id: "agency", label: "Agency", categories: ["profile", "cutover"] },
];

export function AgencyRulesPanel({
  agencies,
  store,
  onSaved,
  audience = "operator",
}: {
  agencies: PendingAgency[];
  store: RulesStore;
  onSaved?: (message: string) => void;
  /** Operator can lock settings. Agency administrators only edit unlocked ones. */
  audience?: "operator" | "agency";
}) {
  const [agencyId, setAgencyId] = useState(agencies[0]?.id ?? "");
  const [effective, setEffective] = useState<EffectiveRule[]>([]);
  const [history, setHistory] = useState<RuleValueRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState<string | boolean>("");
  const [draftWhen, setDraftWhen] = useState(localDateTimeValue(new Date()));
  const [draftReason, setDraftReason] = useState("");
  const [draftLock, setDraftLock] = useState<RuleLock | "">("");
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState(RULE_GROUPS[0].id);
  const [query, setQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);

  useEffect(() => {
    if (!agencyId && agencies[0]) setAgencyId(agencies[0].id);
  }, [agencies, agencyId]);

  const load = () => {
    if (!agencyId) return;
    setLoading(true);
    setError("");
    Promise.all([store.effectiveRules(agencyId), store.history(agencyId)])
      .then(([e, h]) => {
        setEffective(e);
        setHistory(h);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load settings.");
        setLoading(false);
      });
  };
  useEffect(load, [agencyId, store]);

  // Searching or filtering looks across every group.
  const needle = query.trim().toLowerCase();
  const across = needle !== "" || changedOnly;
  const grouped = useMemo(() => {
    const shown = RULE_GROUPS.filter((g) => across || g.id === group).flatMap((g) => g.categories);
    return shown
      .map((category) => ({
        category,
        defs: RULE_CATALOG.filter((d) => d.category === category)
          .filter((d) =>
            needle === "" ||
            `${d.label} ${d.help} ${RULE_CATEGORY_LABELS[d.category]}`.toLowerCase().includes(needle))
          .filter((d) => {
            if (!changedOnly) return true;
            const current = effective.find((e) => e.key === d.key);
            return current !== undefined && current.source !== "default";
          })
          .sort((a, b) => a.sortOrder - b.sortOrder),
      }))
      .filter((g) => g.defs.length > 0);
  }, [group, needle, changedOnly, across, effective]);

  const changed = effective.filter((e) => e.source !== "default").length;
  const agencyName = agencies.find((a) => a.id === agencyId)?.name ?? "";

  const startEdit = (d: RuleDefinition) => {
    const current = effective.find((e) => e.key === d.key);
    const value = current?.value ?? d.platformDefault;
    setEditing(d.key);
    setDraftValue(draftFrom(d, value));
    setDraftWhen(localDateTimeValue(new Date()));
    setDraftReason("");
    setDraftLock("");
    setError("");
  };

  const save = async (d: RuleDefinition) => {
    setBusy(true);
    setError("");
    try {
      const current = effective.find((e) => e.key === d.key);
      const parsed = parseRuleInput(d, draftValue);
      if (parsed === null) throw new Error(`Enter a value for ${d.label}.`);
      const valueChanged = JSON.stringify(parsed) !== JSON.stringify(current?.value ?? d.platformDefault);
      const lockChanged = draftLock !== "" && draftLock !== (current?.lock ?? d.defaultLock);
      if (!valueChanged && !lockChanged) throw new Error("Nothing changed.");
      if (valueChanged) {
        const problem = validateRuleValue(d, parsed);
        if (problem) throw new Error(problem);
      }
      const when = new Date(draftWhen);
      await store.setRule({
        agencyId,
        key: d.key,
        value: valueChanged ? parsed : null,
        reason: draftReason,
        effectiveFrom: Number.isFinite(when.getTime()) ? when.toISOString() : undefined,
        lock: lockChanged ? (draftLock as RuleLock) : null,
      });
      setEditing(null);
      const future = when.getTime() > Date.now() + 60_000;
      onSaved?.(
        future
          ? `${d.label} for ${agencyName} changes on ${fmtWhen(when.toISOString())}.`
          : `${d.label} updated for ${agencyName}.`,
      );
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the setting.");
    } finally {
      setBusy(false);
    }
  };

  if (agencies.length === 0) {
    return (
      <section className="panel">
        <h2>Agency rules</h2>
        <p className="muted">No agencies yet.</p>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="Agency rules">
      <h2>Agency rules</h2>
      <p className="muted">
        {audience === "operator" ? (
          <>
            Every rule is a setting you can change per agency. Changes apply from the time you choose (never backdated),
            need a reason, and keep their history. <Lock size={13} aria-hidden /> Locked settings can only be changed by
            Complyrer; <LockOpen size={13} aria-hidden /> unlocked ones the agency administrator can change too.
          </>
        ) : (
          <>
            Settings Complyrer has unlocked for your agency. Changes apply from the time you choose (never backdated),
            need a reason, and keep their history. Locked settings stay as Complyrer set them.
          </>
        )}
      </p>
      {audience === "operator" && (
      <label className="form-label" style={{ maxWidth: 420 }}>
        Agency
        <select id="rules-agency" value={agencyId} onChange={(e) => { setAgencyId(e.target.value); setEditing(null); }}>
          {agencies.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.agencyCode}
            </option>
          ))}
        </select>
      </label>
      )}
      <p className="muted" aria-live="polite">
        {loading ? "Loading settings…" : `${changed} of ${RULE_CATALOG.length} settings differ from the platform defaults.`}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <label className="form-label" style={{ flex: "1 1 220px", maxWidth: 360 }}>
          Search settings
          <input
            id="rules-search"
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setEditing(null); }}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={changedOnly}
            onChange={(e) => { setChangedOnly(e.target.checked); setEditing(null); }}
          />
          Changed only
        </label>
      </div>
      <ToggleGroup
        className="ger-filters"
        aria-label="Setting groups"
        deselectable={false}
        value={across ? [] : [group]}
        onValueChange={(next) => {
          const id = next[0];
          if (!id) return;
          setGroup(id);
          setQuery("");
          setChangedOnly(false);
          setEditing(null);
        }}
      >
        {RULE_GROUPS.map((g) => (
          <Toggle key={g.id} value={g.id} className={({ pressed }) => (pressed ? "chip selected" : "chip")}>
            {g.label}
          </Toggle>
        ))}
      </ToggleGroup>
      {!loading && grouped.length === 0 && <p className="muted">No settings match.</p>}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {grouped.map(({ category, defs }) => (
        <div key={category} style={{ marginTop: 24 }}>
          <h3>{RULE_CATEGORY_LABELS[category]}</h3>
          {defs.every((d) => d.waitsFor) && (
            <p className="muted">
              You can prepare these now. They take effect when the matching feature is released.
            </p>
          )}
          {category === "events" && (
            <p className="muted">
              Deadlines apply to reports submitted after a change. A shorter state deadline still applies.
            </p>
          )}
          {category === "overtime" && (
            <p className="muted">{RULES_OVERTIME_OWNERSHIP}</p>
          )}
          {category === "accountability" && (
            <p className="muted">{RULES_ACCOUNTABILITY_OWNERSHIP}</p>
          )}
          {category === "events" && needle === "" && !changedOnly && audience === "agency" ? (
            <EventDeadlineGrid
              key={agencyId}
              agencyId={agencyId}
              agencyName={agencyName}
              effective={effective}
              history={history}
              store={store}
              onSaved={onSaved}
              onChanged={load}
            />
          ) : (
          <div className="table-scroll">
            <table style={{ whiteSpace: "normal" }}>
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Default</th>
                  <th>Current</th>
                  {audience === "operator" && <th>Lock</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {defs.map((d) => {
                  const current = effective.find((e) => e.key === d.key);
                  const rows = history.filter((h) => h.key === d.key);
                  const upcoming = rows.filter((h) => h.value !== null && h.effectiveFrom > new Date().toISOString());
                  const isEditing = editing === d.key;
                  const lockedToOperator = (current?.lock ?? d.defaultLock) === "operator";
                  const canChange = audience === "operator" || !lockedToOperator;
                  return (
                    <Fragment key={d.key}>
                      <tr>
                        <td>
                          <strong>{d.label}</strong>
                          {d.help && <div className="muted">{d.help}</div>}
                          {d.waitsFor && (
                            <div className="muted">
                              <strong>Not in use yet</strong> · waits for {d.waitsFor}
                            </div>
                          )}
                        </td>
                        <td>{formatRuleValue(d, d.platformDefault)}</td>
                        <td>
                          <strong>{formatRuleValue(d, current?.value ?? d.platformDefault)}</strong>
                          <div className="muted">{SOURCE_LABEL[current?.source ?? "default"]}</div>
                          {upcoming.map((u) => (
                            <div className="muted" key={u.id}>
                              Changes to {formatRuleValue(d, u.value)} on {fmtWhen(u.effectiveFrom)}
                            </div>
                          ))}
                        </td>
                        {audience === "operator" && (
                        <td>
                          {(current?.lock ?? d.defaultLock) === "operator" ? (
                            <span title="Only Complyrer can change this"><Lock size={14} aria-hidden /> Complyrer</span>
                          ) : (
                            <span title="The agency administrator can change this"><LockOpen size={14} aria-hidden /> Agency</span>
                          )}
                        </td>
                        )}
                        <td style={{ whiteSpace: "nowrap" }}>
                          {canChange ? (
                            <button className="button" type="button" onClick={() => startEdit(d)} aria-label={`Change ${d.label}`}>
                              Change
                            </button>
                          ) : (
                            <span className="muted">Set by Complyrer</span>
                          )}{" "}
                          {rows.length > 0 && (
                            <button
                              className="button"
                              type="button"
                              onClick={() => setShowHistory(showHistory === d.key ? null : d.key)}
                              aria-label={`History for ${d.label}`}
                            >
                              <History size={14} aria-hidden /> {rows.length}
                            </button>
                          )}
                        </td>
                      </tr>
                      {isEditing && (
                        <tr>
                          <td colSpan={audience === "operator" ? 5 : 4}>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                              <label className="form-label">
                                New value{d.unit ? ` (${d.unit})` : ""}
                                {d.valueType === "boolean" ? (
                                  <select id={`rule-${d.key}-value`} value={String(draftValue)} onChange={(e) => setDraftValue(e.target.value === "true")}>
                                    <option value="true">On</option>
                                    <option value="false">Off</option>
                                  </select>
                                ) : d.valueType === "enum" ? (
                                  <select id={`rule-${d.key}-value`} value={String(draftValue)} onChange={(e) => setDraftValue(e.target.value)}>
                                    {(d.allowedValues ?? []).map((v) => (
                                      <option key={v} value={v}>{formatRuleValue(d, v)}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    id={`rule-${d.key}-value`}
                                    type={d.valueType === "date" ? "date" : "text"}
                                    maxLength={d.valueType === "text" ? d.max : undefined}
                                    value={String(draftValue)}
                                    inputMode={d.valueType === "text" || d.valueType === "date" ? undefined : "decimal"}
                                    placeholder={d.valueType === "number_list" ? "e.g. 30, 14, 7" : ""}
                                    onChange={(e) => setDraftValue(e.target.value)}
                                  />
                                )}
                              </label>
                              <label className="form-label">
                                Takes effect
                                <input id={`rule-${d.key}-when`} type="datetime-local" value={draftWhen} onChange={(e) => setDraftWhen(e.target.value)} />
                              </label>
                              {audience === "operator" && (
                              <label className="form-label">
                                Who can change it
                                <select id={`rule-${d.key}-lock`} value={draftLock} onChange={(e) => setDraftLock(e.target.value as RuleLock | "")}>
                                  <option value="">Keep as is</option>
                                  <option value="operator">Only Complyrer</option>
                                  <option value="agency">Agency administrator too</option>
                                </select>
                              </label>
                              )}
                              <label className="form-label" style={{ flex: "1 1 240px" }}>
                                Reason
                                <input id={`rule-${d.key}-reason`} value={draftReason} placeholder="e.g. Agency contract allows 45 hours" onChange={(e) => setDraftReason(e.target.value)} />
                              </label>
                              <button className="button" type="button" disabled={busy} onClick={() => setDraftValue(draftFrom(d, d.platformDefault))}>
                                <RotateCcw size={14} aria-hidden /> Use default
                              </button>
                              <button className="button primary" type="button" disabled={busy} onClick={() => save(d)}>
                                <Save size={14} aria-hidden /> Save
                              </button>
                              <button className="button" type="button" onClick={() => setEditing(null)}>
                                <X size={14} aria-hidden /> Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                      {showHistory === d.key && (
                        <tr>
                          <td colSpan={audience === "operator" ? 5 : 4}>
                            <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>
                              {rows.map((h) => (
                                <li key={h.id}>
                                  {fmtWhen(h.createdAt)} · {h.setByName || "Someone"}
                                  {h.setAsOperator ? " (Complyrer)" : ""}:{" "}
                                  {h.value !== null ? `set to ${formatRuleValue(d, h.value)}` : ""}
                                  {h.value !== null && h.lock ? " and " : ""}
                                  {h.lock ? (h.lock === "operator" ? "locked to Complyrer" : "unlocked for the agency") : ""}
                                  {h.effectiveFrom > h.createdAt ? `, effective ${fmtWhen(h.effectiveFrom)}` : ""} · “{h.reason}”
                                </li>
                              ))}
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
          )}
        </div>
      ))}
    </section>
  );
}

const EVENT_STEPS = [
  { suffix: "approve_hours", label: "Approve" },
  { suffix: "followup_hours", label: "Start follow-up" },
  { suffix: "close_days", label: "Close" },
] as const;

/** Four severities by three deadlines, changed one severity at a time. */
function EventDeadlineGrid({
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
    const changes = defs.flatMap((d, i) => (values[i] === valueOf(d) ? [] : [{ d, value: values[i] as RuleValue }]));
    if (changes.length === 0) return setError("Nothing changed.");
    if (!reason.trim()) return setError("Add a reason for the change.");
    const at = new Date(when);
    setBusy(true);
    const saved: string[] = [];
    try {
      for (const { d, value } of changes) {
        await store.setRule({
          agencyId,
          key: d.key,
          value,
          reason,
          effectiveFrom: Number.isFinite(at.getTime()) ? at.toISOString() : undefined,
          lock: null,
        });
        saved.push(d.label);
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
                          .filter((h) => h.key === d.key && h.value !== null && h.effectiveFrom > new Date().toISOString())
                          .map((h) => (
                            <div className="muted" key={h.id}>
                              Changes to {formatRuleValue(d, h.value)} on {fmtWhen(h.effectiveFrom)}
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
                                onChange={(e) => setDraft(draft.map((v, n) => (n === i ? e.target.value : v)))}
                              />
                            </label>
                          ))}
                          <label className="form-label">
                            Takes effect
                            <input id={`events-${severity}-when`} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
                          </label>
                          <label className="form-label" style={{ flex: "1 1 240px" }}>
                            Reason
                            <input id={`events-${severity}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
                          </label>
                          <button className="button" type="button" disabled={busy} onClick={() => setDraft(defs.map((d) => String(d.platformDefault)))}>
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
                                {h.value !== null ? ` set to ${formatRuleValue(d, h.value)}` : ""}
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

/** Settings page for an agency administrator. Locked rows stay read-only. */
export function AgencyAdminRules({
  session,
  onSaved,
}: {
  session: SessionUser;
  onSaved?: (message: string) => void;
}) {
  const store = useMemo(
    () =>
      createRulesStore({
        userId: session.userId,
        fullName: session.fullName,
        isOperator: Boolean(session.platformAdmin),
        adminOfAgencyId: session.agencyId,
        memberOfAgencyIds: [session.agencyId],
      }),
    [session.userId, session.fullName, session.agencyId, session.platformAdmin],
  );
  const agency: PendingAgency = {
    id: session.agencyId,
    name: session.agencyName,
    agencyCode: session.agencyCode,
    stateCode: "",
    provisionedBy: "self",
    status: "active",
  };
  return <AgencyRulesPanel agencies={[agency]} store={store} onSaved={onSaved} audience="agency" />;
}
