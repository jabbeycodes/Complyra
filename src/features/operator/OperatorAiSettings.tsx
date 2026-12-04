/**
 * Operator AI setup: the platform's AI connection and default model, each
 * agency's AI extraction switch and model, and what the AI reads.
 *
 * Credentials are never typed or shown here: the Vertex AI service account,
 * project and region are server secrets. Turning AI on for an agency records
 * the operator's confirmation that the Google Cloud BAA and the agency's
 * authorization are in place; it does not create either.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, PageHeading } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  AI_LIMITS,
  AI_USES,
  SUGGESTED_AI_MODELS,
  validateAiModel,
  type OperatorAiSetup,
} from "../../data/operatorAi";
import "./operator.css";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-US", {
        timeZone: "America/Chicago",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";

export default function OperatorAiSettings({
  initialAgencyId,
  onSaved,
}: {
  initialAgencyId?: string | null;
  onSaved: (message: string) => void;
}) {
  const { api, session, usingHostedBackend } = useData();
  const [setup, setSetup] = useState<OperatorAiSetup | null>(null);
  const [loadError, setLoadError] = useState("");
  const [agencyId, setAgencyId] = useState(initialAgencyId ?? "");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const next = await api.operatorAiSetup();
      setSetup(next);
      setAgencyId((current) =>
        next.agencies.some((a) => a.agencyId === current) ? current : next.agencies[0]?.agencyId ?? "",
      );
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [api]);

  useEffect(() => {
    if (session?.platformAdmin) void load();
  }, [load, session?.platformAdmin]);

  if (!session?.platformAdmin) {
    return (
      <div className="operator">
        <PageHeading title="AI settings" />
        <p role="alert">AI settings are limited to the Complyrer operator.</p>
      </div>
    );
  }

  return (
    <div className="operator operator-ai">
      <PageHeading
        title="AI settings"
        description="The AI connection, the model each agency uses, and which agencies have AI extraction on."
      />
      {loadError && (
        <p className="inline-error" role="alert">
          {loadError}{" "}
          <button className="button" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!setup && !loadError && <p className="muted" role="status">Loading the AI setup…</p>}
      {setup && (
        <>
          <ConnectionPanel setup={setup} hosted={usingHostedBackend} onChecked={load} />
          <DefaultModelPanel setup={setup} onSaved={onSaved} onChanged={load} />
          <AgencyPanel
            setup={setup}
            agencyId={agencyId}
            onAgencyChange={setAgencyId}
            onSaved={onSaved}
            onChanged={load}
          />
          <UsesPanel />
        </>
      )}
    </div>
  );
}

function ConnectionPanel({
  setup,
  hosted,
  onChecked,
}: {
  setup: OperatorAiSetup;
  hosted: boolean;
  onChecked: () => Promise<void>;
}) {
  const { api } = useData();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const p = setup.platform;

  async function check() {
    setBusy(true);
    setResult(null);
    try {
      const outcome = await api.operatorCheckAiConnection();
      setResult(
        outcome.ok
          ? { ok: true, text: `Connected: ${outcome.model ?? "the default model"} answered.` }
          : { ok: false, text: outcome.error ?? "The check failed." },
      );
      await onChecked();
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Connection">
      <h2>Connection</h2>
      <dl className="op-facts">
        <div><dt>Provider</dt><dd>Google Vertex AI (Gemini)</dd></div>
        <div><dt>Project</dt><dd>{p.vertexProjectId ?? "Shown after a connection check"}</dd></div>
        <div><dt>Region</dt><dd>{p.vertexLocation ?? "Shown after a connection check"}</dd></div>
        <div>
          <dt>Last check</dt>
          <dd>
            {p.lastCheckAt ? (
              <>
                <Badge status={p.lastCheckOk ? "Connected" : "Failed"} /> {when(p.lastCheckAt)}
                {p.lastCheckModel ? ` · ${p.lastCheckModel}` : ""}
                {!p.lastCheckOk && p.lastCheckError && <small className="op-error">{p.lastCheckError}</small>}
              </>
            ) : (
              "Never checked"
            )}
          </dd>
        </div>
      </dl>
      <p className="muted">
        The service account, project and region are server secrets
        (<code>VERTEX_SERVICE_ACCOUNT_JSON</code>, <code>VERTEX_PROJECT_ID</code>,{" "}
        <code>VERTEX_LOCATION</code>). They are never typed or shown here. Check connection
        sends a one-word test to the default model and records the result.
        {!hosted && " This is the local demo, so the check cannot reach Google."}
      </p>
      <div className="op-filters">
        <button className="button" type="button" onClick={() => void check()} disabled={busy}>
          {busy ? "Checking…" : "Check connection"}
        </button>
      </div>
      {result && (
        <p className={result.ok ? "op-ok" : "inline-error"} role={result.ok ? "status" : "alert"}>
          {result.text}
        </p>
      )}
    </section>
  );
}

function DefaultModelPanel({
  setup,
  onSaved,
  onChanged,
}: {
  setup: OperatorAiSetup;
  onSaved: (message: string) => void;
  onChanged: () => Promise<void>;
}) {
  const { api } = useData();
  const [model, setModel] = useState(setup.platform.defaultModel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      const valid = validateAiModel(model);
      if (!valid) throw new Error("Enter the default model.");
      await api.operatorSetPlatformAi(valid);
      onSaved(`Default model saved: ${valid}.`);
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Default model">
      <h2>Default model</h2>
      <p className="muted">Every agency uses this model unless you choose another one for it below.</p>
      <div className="op-inline-form">
        <label className="form-label">
          Default model
          <input
            value={model}
            list="ai-model-suggestions"
            maxLength={120}
            onChange={(e) => setModel(e.target.value)}
            disabled={busy}
          />
        </label>
        <button className="button primary" type="button" onClick={() => void save()} disabled={busy}>
          Save default model
        </button>
      </div>
      <datalist id="ai-model-suggestions">
        {SUGGESTED_AI_MODELS.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </section>
  );
}

function AgencyPanel({
  setup,
  agencyId,
  onAgencyChange,
  onSaved,
  onChanged,
}: {
  setup: OperatorAiSetup;
  agencyId: string;
  onAgencyChange: (id: string) => void;
  onSaved: (message: string) => void;
  onChanged: () => Promise<void>;
}) {
  const { api } = useData();
  const agency = useMemo(
    () => setup.agencies.find((a) => a.agencyId === agencyId) ?? null,
    [setup.agencies, agencyId],
  );
  const [enabled, setEnabled] = useState(false);
  const [model, setModel] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setEnabled(agency?.enabled ?? false);
    setModel(agency?.model ?? "");
    setConfirmed(false);
    setError("");
  }, [agency]);

  const turningOn = Boolean(agency) && enabled && !agency!.enabled;
  const on = setup.agencies.filter((a) => a.enabled).length;

  async function save() {
    if (!agency) return;
    setBusy(true);
    setError("");
    try {
      await api.operatorSetAgencyAi({
        agencyId: agency.agencyId,
        enabled,
        model: validateAiModel(model),
        authorizationConfirmed: confirmed,
      });
      onSaved(
        enabled === agency.enabled
          ? `AI settings saved for ${agency.name}.`
          : `AI extraction is ${enabled ? "on" : "off"} for ${agency.name}.`,
      );
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Agency AI extraction">
      <h2>Agency AI extraction</h2>
      <p className="muted">
        On for {on} of {setup.agencies.length} agencies. AI extraction is off until you turn it on.
      </p>
      <div className="form-label">
        <label htmlFor="ai-agency">Agency</label>
        <select id="ai-agency" value={agencyId} onChange={(e) => onAgencyChange(e.target.value)} disabled={busy}>
          {setup.agencies.map((a) => (
            <option key={a.agencyId} value={a.agencyId}>
              {a.name} · {a.agencyCode}
            </option>
          ))}
        </select>
      </div>
      {agency && (
        <>
          <ul className="op-list">
            <li className="op-row">
              <span className="op-row-main">
                <strong>{agency.name}</strong>
                <small>
                  Model {agency.effectiveModel}
                  {agency.model ? "" : " (platform default)"}
                  {agency.authorizationConfirmedAt &&
                    ` · Confirmed by ${agency.authorizationConfirmedByName ?? "the operator"} on ${when(agency.authorizationConfirmedAt)}`}
                </small>
              </span>
              <Badge status={agency.enabled ? "On" : "Off"} />
            </li>
          </ul>
          <label className="form-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={busy}
            />
            <span>Turn on AI extraction for this agency</span>
          </label>
          <label className="form-label">
            Model for this agency
            <input
              value={model}
              list="ai-model-suggestions"
              maxLength={120}
              placeholder={`Platform default (${setup.platform.defaultModel})`}
              onChange={(e) => setModel(e.target.value)}
              disabled={busy}
            />
          </label>
          {turningOn && (
            <label className="form-check op-confirm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                disabled={busy}
              />
              <span>
                I confirm the Google Cloud BAA covers this project and {agency.name} has
                authorized AI reading of its documents. This records my confirmation; it does
                not sign an agreement.
              </span>
            </label>
          )}
          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="op-filters">
            <button
              className="button primary"
              type="button"
              onClick={() => void save()}
              disabled={busy || (turningOn && !confirmed)}
            >
              Save agency settings
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function UsesPanel() {
  return (
    <section className="panel" aria-label="What the AI reads">
      <h2>What the AI reads</h2>
      <ul className="op-list">
        {AI_USES.map((use) => (
          <li key={use.name} className="op-row">
            <span className="op-row-main">
              <strong>{use.name}</strong>
              <small>{use.detail}</small>
            </span>
          </li>
        ))}
      </ul>
      <h3>Limits</h3>
      <ul className="op-limits">
        <li>Files up to {Math.round(AI_LIMITS.maxUploadBytes / (1024 * 1024))} MB.</li>
        <li>{AI_LIMITS.fileTypes}</li>
        <li>{AI_LIMITS.textOnly}</li>
        <li>The first {AI_LIMITS.maxCharacters.toLocaleString("en-US")} characters of a document are read.</li>
        <li>Nothing the AI proposes is tracked until a reviewer approves it.</li>
      </ul>
    </section>
  );
}
