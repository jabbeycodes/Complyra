/** Platform owner settings: every configurable rule for a chosen agency, and who sets the rest. */
import { useEffect, useMemo, useState } from "react";
import { useData } from "../../data/DataProvider";
import type { OperatorAgencyAi } from "../../data/operatorAi";
import { Badge, PageHeading } from "../../components";
import { createRulesStore } from "../../data/rulesStore";
import type { SessionUser } from "../../data/types";
import { AgencyRulesPanel } from "../AgencyRulesPanel";
import { useAgencies } from "./useAgencies";
import "./operator.css";

const AGENCY_OWNED = [
  ["Agency logo", "On the app, printed packets and PDFs"],
  ["Monthly check due dates", "Equipment, drills and safety day"],
  ["Electronic signature methods", "Draw, type or upload"],
  ["Roles and access", "What each role in the agency can do"],
  ["Homes, staff and Individuals", "Added by the agency after it is approved"],
] as const;

export default function OperatorSettings({
  session,
  hosted,
  initialAgencyId,
  onNavigate,
  onOpenAi,
  onSaved,
}: {
  session: SessionUser;
  hosted: boolean;
  initialAgencyId: string | null;
  onNavigate: (page: string) => void;
  onOpenAi: (agencyId: string) => void;
  onSaved: (message: string) => void;
}) {
  const { api } = useData();
  const { agencies, error, load } = useAgencies(onSaved);
  const [chosenId, setChosenId] = useState<string | null>(initialAgencyId);
  const [ai, setAi] = useState<OperatorAgencyAi[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .operatorAiSetup()
      .then((setup) => !cancelled && setAi(setup.agencies))
      .catch(() => !cancelled && setAi([]));
    return () => {
      cancelled = true;
    };
  }, [api]);
  const chosenAi = ai?.find((a) => a.agencyId === chosenId) ?? null;
  const store = useMemo(
    () =>
      createRulesStore({
        userId: session.userId,
        fullName: session.fullName,
        isOperator: Boolean(session.platformAdmin),
        adminOfAgencyId: null,
        memberOfAgencyIds: [session.agencyId],
      }),
    [session.userId, session.fullName, session.platformAdmin, session.agencyId],
  );
  const active = useMemo(() => (agencies ?? []).filter((a) => a.status === "active"), [agencies]);
  return (
    <div className="operator">
      <PageHeading title="Settings" description="Set each agency's rules, and choose which ones it may change itself." />
      {error && (
        <p className="inline-error" role="alert">
          {error} <button className="button" type="button" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {!agencies && !error && <p className="muted" role="status">Loading agencies…</p>}
      {agencies && (
        <AgencyRulesPanel
          key={initialAgencyId ?? "first"}
          agencies={active}
          initialAgencyId={initialAgencyId ?? undefined}
          onAgencyChange={setChosenId}
          store={store}
          onSaved={onSaved}
        />
      )}
      {chosenId && (
        <section className="panel" aria-label="AI extraction">
          <h2>AI extraction</h2>
          <ul className="op-list">
            <li className="op-row">
              <span className="op-row-main">
                <strong>{chosenAi ? chosenAi.name : "This agency"}</strong>
                <small>
                  {chosenAi
                    ? chosenAi.enabled
                      ? `On · model ${chosenAi.effectiveModel}`
                      : "Off. Turn it on once the Google Cloud BAA and the agency's authorization are in place."
                    : "Loading…"}
                </small>
              </span>
              <button className="button" type="button" onClick={() => onOpenAi(chosenId)}>
                Open AI setup
              </button>
            </li>
          </ul>
        </section>
      )}
      <section className="panel" aria-label="Set by each agency">
        <h2>Set by each agency</h2>
        <p className="muted">Agency administrators set these in their own Settings. You cannot change them here.</p>
        <ul className="op-list">
          {AGENCY_OWNED.map(([label, hint]) => (
            <li key={label} className="op-row">
              <span className="op-row-main"><strong>{label}</strong><small>{hint}</small></span>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel" aria-label="Complyrer">
        <h2>Complyrer</h2>
        <ul className="op-list">
          <li className="op-row">
            <span className="op-row-main">
              <strong>AI settings</strong>
              <small>Connection, default model, and AI extraction for every agency</small>
            </span>
            <button className="button" type="button" onClick={() => onNavigate("AI settings")}>Open</button>
          </li>
          <li className="op-row">
            <span className="op-row-main"><strong>Signed in as</strong><small>{session.fullName} ({session.username})</small></span>
            <Badge status="Operator" />
          </li>
          <li className="op-row">
            <span className="op-row-main"><strong>Workspace</strong><small>{session.agencyCode}</small></span>
            <Badge status={hosted ? "Hosted backend" : "Local workspace"} />
          </li>
        </ul>
      </section>
    </div>
  );
}
