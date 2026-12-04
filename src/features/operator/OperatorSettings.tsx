/** Platform owner settings: every configurable rule for a chosen agency, and who sets the rest. */
import { useMemo } from "react";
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
  onSaved,
}: {
  session: SessionUser;
  hosted: boolean;
  initialAgencyId: string | null;
  onNavigate: (page: string) => void;
  onSaved: (message: string) => void;
}) {
  const { agencies, error, load } = useAgencies(onSaved);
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
          store={store}
          onSaved={onSaved}
        />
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
              <strong>AI document reading</strong>
              <small>Service account, and the model for the Complyrer workspace</small>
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
