/**
 * Agency rules. The Complyrer operator can change every setting and its
 * lock, apply one change to several agencies, and copy settings between
 * them. An agency administrator (Settings) can change the ones left unlocked.
 * Changes take effect now or later, never backdated, need a reason, and keep
 * their history. Rules live in src/data/rules.ts and the database functions
 * in 20260926120000_rule_settings.sql.
 *
 * A rule whose feature is not built yet carries `waitsFor` in the catalog and
 * shows "Not in use yet"; every other rule is live. Administrators edit event
 * deadlines in one grid, a severity at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Clock, Copy, Search } from "lucide-react";
import {
  RULE_BY_KEY,
  RULE_CATALOG,
  RULE_CATEGORY_LABELS,
  formatRuleValue,
  type EffectiveRule,
  type RuleCategory,
  type RuleValueRow,
} from "../data/rules";
import { RULE_EFFECT_NOTES } from "./rules/ruleEffects";
import { createRulesStore, type RulesStore } from "../data/rulesStore";
import {
  RULES_ACCOUNTABILITY_OWNERSHIP,
  RULES_OVERTIME_OWNERSHIP,
} from "./ruleOwnership";
import type { PendingAgency, SessionUser } from "../data/types";
import { CopyRules } from "./rules/CopyRules";
import { EventDeadlineGrid } from "./rules/EventDeadlineGrid";
import { LockLabel, RuleEditor, fmtWhen, historyText } from "./rules/RuleEditor";
import { filterRules, isChanged, lockOf, upcomingChanges, type RuleShow } from "./rules/ruleView";
import "./rules/rules.css";

const CATEGORIES = [...new Set(RULE_CATALOG.map((d) => d.category))];
const NOTES: Partial<Record<RuleCategory, string>> = {
  overtime: RULES_OVERTIME_OWNERSHIP,
  accountability: RULES_ACCOUNTABILITY_OWNERSHIP,
};

export function AgencyRulesPanel({
  agencies,
  store,
  onSaved,
  audience = "operator",
  initialAgencyId,
  onAgencyChange,
}: {
  agencies: PendingAgency[];
  store: RulesStore;
  onSaved?: (message: string) => void;
  /** Operator can lock settings. Agency administrators only edit unlocked ones. */
  audience?: "operator" | "agency";
  initialAgencyId?: string;
  /** Told which agency is chosen, so a page can show more about it. */
  onAgencyChange?: (agencyId: string) => void;
}) {
  const [agencyId, setAgencyId] = useState(
    agencies.find((a) => a.id === initialAgencyId)?.id ?? agencies[0]?.id ?? "",
  );
  useEffect(() => {
    if (agencyId) onAgencyChange?.(agencyId);
  }, [agencyId, onAgencyChange]);
  // Values are kept with the agency they belong to, so one agency's settings
  // can never show under another's name, and a failed load shows no values.
  const [loaded, setLoaded] = useState<{ agencyId: string; effective: EffectiveRule[]; history: RuleValueRow[] } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<RuleCategory | "all">("all");
  const [show, setShow] = useState<RuleShow>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [allRecent, setAllRecent] = useState(false);

  useEffect(() => {
    if (!agencyId && agencies[0]) setAgencyId(agencies[0].id);
  }, [agencies, agencyId]);

  const request = useRef(0);
  const load = useCallback(() => {
    if (!agencyId) return;
    const mine = ++request.current;
    setError("");
    Promise.all([store.effectiveRules(agencyId), store.history(agencyId)]).then(
      ([effective, history]) => {
        if (mine === request.current) setLoaded({ agencyId, effective, history });
      },
      (err) => {
        if (mine !== request.current) return;
        setLoaded(null);
        setError(err instanceof Error ? err.message : "Could not load settings.");
      },
    );
  }, [agencyId, store]);
  useEffect(() => {
    load();
    return () => { request.current += 1; };
  }, [load]);

  const ready = loaded?.agencyId === agencyId ? loaded : null;
  const effective = useMemo(() => ready?.effective ?? [], [ready]);
  const history = useMemo(() => ready?.history ?? [], [ready]);
  const upcoming = useMemo(
    () => new Map(RULE_CATALOG.map((d) => [d.key, upcomingChanges(d, history, new Date())])),
    [history],
  );
  const scheduled = useMemo(() => new Set([...upcoming].filter(([, c]) => c.length).map(([key]) => key)), [upcoming]);

  if (agencies.length === 0) {
    return (
      <section className="panel">
        <h2>Agency rules</h2>
        <p className="muted">No agencies yet.</p>
      </section>
    );
  }

  const ruleFor = (key: string) => effective.find((e) => e.key === key);
  const agency = agencies.find((a) => a.id === agencyId) ?? agencies[0];
  const others = audience === "operator" ? agencies.filter((a) => a.id !== agency.id) : [];
  const count = (next: RuleShow) => filterRules({ query: "", category: "all", show: next, effective, scheduled }).length;
  const shown = filterRules({ query, category, show, effective, scheduled });
  const searching = query.trim() !== "";
  const saved = (message: string) => { onSaved?.(message); load(); };
  const openDef = openKey ? RULE_BY_KEY.get(openKey) : undefined;
  const filters: [RuleShow, string][] = [
    ["all", "All"],
    ["changed", "Changed"],
    ["scheduled", "Scheduled"],
    ["locked", audience === "operator" ? "Only Complyrer" : "Locked"],
    ["agency", audience === "operator" ? "Agency can change" : "You can change"],
  ];
  const recent = allRecent ? history : history.slice(0, 5);

  return (
    <section className="panel rules" aria-label="Agency rules">
      <div className="rules-head">
        <div>
          <h2>Agency rules</h2>
          <p>
            {audience === "operator"
              ? "Changes are dated, need a reason and keep their history."
              : "You can change the settings Complyrer has unlocked for your agency."}
          </p>
        </div>
        {others.length > 0 && (
          <button type="button" className="button" disabled={!ready} onClick={() => setCopying(true)}>
            <Copy size={16} aria-hidden /> Copy from another agency
          </button>
        )}
      </div>
      <div className="rules-tools">
        {audience === "operator" && (
          <label className="rule-field">
            <span className="rule-field-label">Agency</span>
            <select id="rules-agency" value={agency.id} onChange={(e) => { setAgencyId(e.target.value); setAllRecent(false); }}>
              {agencies.map((a) => (
                <option key={a.id} value={a.id}>{a.name} · {a.agencyCode}</option>
              ))}
            </select>
          </label>
        )}
        <label className="rule-field">
          <span className="rule-field-label">Find a setting</span>
          <span className="rules-search">
            <Search size={18} aria-hidden />
            <input type="search" value={query} placeholder="e.g. overtime, PRN, reminder" onChange={(e) => setQuery(e.target.value)} />
          </span>
        </label>
        <label className="rule-field rules-category">
          <span className="rule-field-label">Category</span>
          <select value={category} onChange={(e) => { setCategory(e.target.value as RuleCategory | "all"); setQuery(""); }}>
            <option value="all">All categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{RULE_CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>
        <label className="rule-field rules-show">
          <span className="rule-field-label">Show</span>
          <select value={show} onChange={(e) => setShow(e.target.value as RuleShow)}>
            {filters.map(([key, label]) => <option key={key} value={key}>{label}{ready ? ` (${count(key)})` : ""}</option>)}
          </select>
        </label>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error} <button className="button" type="button" onClick={load}>Try again</button>
        </p>
      )}
      {!ready && !error && <p aria-live="polite">Loading settings…</p>}
      {ready && (
        <>
          <div className="rules-filters" role="group" aria-label="Show">
            {filters.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)}>
                {label} <span>{count(key)}</span>
              </button>
            ))}
          </div>
          <p className="sr-only" aria-live="polite">{shown.length} settings shown</p>
          <div className="rules-body">
            <nav className="rules-nav" aria-label="Categories">
              {(["all", ...CATEGORIES] as const).map((c) => {
                const changes = RULE_CATALOG.filter((d) => (c === "all" || d.category === c) && isChanged(d, ruleFor(d.key))).length;
                return (
                  <button key={c} type="button" aria-current={!searching && category === c ? "true" : undefined} onClick={() => { setCategory(c); setQuery(""); }}>
                    {c === "all" ? "All categories" : RULE_CATEGORY_LABELS[c]}
                    {changes > 0 && <span>{changes} changed</span>}
                  </button>
                );
              })}
            </nav>
            <div className="rules-list">
              {shown.length === 0 && (
                <div className="rules-empty">
                  <p>No settings match.</p>
                  <button type="button" className="button" onClick={() => { setQuery(""); setShow("all"); setCategory("all"); }}>Show all settings</button>
                </div>
              )}
              {CATEGORIES.filter((c) => shown.some((d) => d.category === c)).map((c) => (
                <section key={c} aria-label={RULE_CATEGORY_LABELS[c]}>
                  <h3>{RULE_CATEGORY_LABELS[c]}</h3>
                  {RULE_CATALOG.filter((d) => d.category === c).every((d) => d.waitsFor) && (
                    <p className="rules-note">You can prepare these now. They take effect when the matching feature is released.</p>
                  )}
                  {c === "events" && (
                    <p className="rules-note">Deadlines apply to reports submitted after a change. A shorter state deadline still applies.</p>
                  )}
                  {c === "events" && audience === "agency" && !searching && show === "all" ? (
                    <EventDeadlineGrid
                      key={agency.id}
                      agencyId={agency.id}
                      agencyName={agency.name}
                      effective={effective}
                      history={history}
                      store={store}
                      onSaved={onSaved}
                      onChanged={load}
                    />
                  ) : (
                  <ul>
                    {shown.filter((d) => d.category === c).sort((a, b) => a.sortOrder - b.sortOrder).map((d) => {
                      const rule = ruleFor(d.key);
                      const next = upcoming.get(d.key)?.[0];
                      return (
                        <li key={d.key}>
                          <button type="button" className="rule-row" onClick={() => setOpenKey(d.key)}>
                            <span className="rule-row-main">
                              <strong>{d.label}</strong>
                              {d.help && <small>{d.help}</small>}
                              {RULE_EFFECT_NOTES[d.key] && <small className="rule-effect">{RULE_EFFECT_NOTES[d.key]}</small>}
                              {d.waitsFor && <small className="rule-waits"><strong>Not in use yet</strong> · waits for {d.waitsFor}</small>}
                              <LockLabel lock={lockOf(d, rule)} />
                            </span>
                            <span className="rule-row-value">
                              <strong>{formatRuleValue(d, rule?.value)}</strong>
                              {isChanged(d, rule) && <small>Default {formatRuleValue(d, d.platformDefault)}</small>}
                              {next && <small className="rule-next"><Clock size={14} aria-hidden /> {formatRuleValue(d, next.value)} on {fmtWhen(next.effectiveFrom)}</small>}
                            </span>
                            <ChevronRight size={18} aria-hidden />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  )}
                  {NOTES[c] && <p className="rules-note">{NOTES[c]}</p>}
                </section>
              ))}
            </div>
          </div>
          {history.length > 0 && (
            <section className="rules-recent" aria-label="Recent changes">
              <h3>Recent changes</h3>
              <ol>
                {recent.map((h) => {
                  const d = RULE_BY_KEY.get(h.key);
                  return d && (
                    <li key={h.id}>
                      <strong>{d.label}</strong>
                      <span>{historyText(d, h)} · “{h.reason}”</span>
                      <small>{h.setByName || "Someone"}{h.setAsOperator ? " (Complyrer)" : ""} · {fmtWhen(h.createdAt)}</small>
                    </li>
                  );
                })}
              </ol>
              {history.length > 5 && (
                <button type="button" className="button" onClick={() => setAllRecent(!allRecent)}>
                  {allRecent ? "Show fewer" : `Show all ${history.length}`}
                </button>
              )}
            </section>
          )}
        </>
      )}
      {openDef && ready && (
        <RuleEditor
          key={openDef.key}
          def={openDef}
          agency={agency}
          otherAgencies={others}
          effective={effective}
          history={history}
          store={store}
          audience={audience}
          onClose={() => setOpenKey(null)}
          onSaved={saved}
        />
      )}
      {copying && ready && (
        <CopyRules agency={agency} sources={others} effective={effective} store={store} onClose={() => setCopying(false)} onSaved={saved} />
      )}
    </section>
  );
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
