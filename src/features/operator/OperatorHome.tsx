/** The operator's landing page: what needs a decision, and the way in to everything else. */
import { Building2, ChevronRight, KeyRound, ServerCog, Settings, Users } from "lucide-react";
import { PageHeading } from "../../components";
import type { SessionUser } from "../../data/types";
import { pageVisible } from "../../data/status";
import NewAgencies from "./NewAgencies";
import PendingReview from "./PendingReview";
import { ALL_AGENCIES, agencyCounts, customersOnly, type AgencyView } from "./operatorNav";
import { useAgencies } from "./useAgencies";
import "./operator.css";

const LINKS = [
  { page: "Agencies", hint: "Find an agency or set up a new one", Icon: Building2 },
  { page: "Settings", hint: "Every rule, agency by agency", Icon: Settings },
  { page: "AI settings", hint: "Model and service account", Icon: ServerCog },
  { page: "Staff", hint: "The Complyrer team", Icon: Users },
  { page: "Roles & access", hint: "What each Complyrer role can do", Icon: KeyRound },
] as const;

export default function OperatorHome({
  session,
  onNavigate,
  onOpenAgencies,
  onSaved,
}: {
  session: SessionUser;
  onNavigate: (page: string) => void;
  onOpenAgencies: (view: AgencyView) => void;
  onSaved: (message: string) => void;
}) {
  const { agencies, error, load, review } = useAgencies(onSaved);
  const pending = (agencies ?? []).filter((a) => a.status === "pending");
  const customers = customersOnly(agencies ?? []);
  const counts = agencyCounts(customers);
  const stats = [
    ["active", "Active", counts.active],
    ["pending", "Waiting", counts.pending],
    ["rejected", "Rejected", counts.rejected],
    ...(counts.suspended > 0 ? ([["suspended", "Suspended", counts.suspended]] as const) : []),
  ] as const;
  return (
    <div className="operator">
      <PageHeading title="Platform" description="Agencies using Complyrer, and what needs your decision." />
      {error && (
        <p className="inline-error" role="alert">
          {error}{" "}
          <button className="button" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!agencies && !error && <p className="muted" role="status">Loading agencies…</p>}
      {agencies && (
        <>
          <ul className="op-stats" aria-label="Customer agencies by status">
            {stats.map(([status, label, count]) => (
              <li key={status}>
                <button type="button" onClick={() => onOpenAgencies({ ...ALL_AGENCIES, status, kind: "customer" })}>
                  <span>{label}</span> <strong>{count}</strong>
                </button>
              </li>
            ))}
          </ul>
          {customers.length < agencies.length && (
            <p className="muted op-stats-note">Customers only. The demo and Complyrer&apos;s own agency are not counted.</p>
          )}
          <section className="panel" aria-label="Waiting for review">
            <h2>Waiting for review</h2>
            {pending.length === 0 ? (
              <p className="muted">No agencies are waiting.</p>
            ) : (
              <PendingReview agencies={pending} onReview={review} onStale={() => void load()} />
            )}
          </section>
          <NewAgencies customers={customers} onOpenAgencies={onOpenAgencies} />
        </>
      )}
      <section className="panel" aria-label="Manage the platform">
        <h2>Manage the platform</h2>
        <ul className="op-list">
          {LINKS.filter((link) => pageVisible(session, link.page)).map(({ page, hint, Icon }) => (
            <li key={page}>
              <button type="button" className="op-row op-link" onClick={() => onNavigate(page)}>
                <Icon size={20} aria-hidden />
                <span className="op-row-main">
                  <strong>{page}</strong>
                  <small>{hint}</small>
                </span>
                <ChevronRight size={18} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
