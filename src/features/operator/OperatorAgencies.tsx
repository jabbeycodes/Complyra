/** Every agency on the platform: find one, review it, open its settings, or set up another. */
import { useState } from "react";
import { Building2, Pause, Play, Settings } from "lucide-react";
import { Badge, Modal, PageHeading } from "../../components";
import { AgencySetupForm } from "../PlatformConsole";
import type { OperatorAgency } from "../../data/types";
import AgencyReviewDialog from "./AgencyReviewDialog";
import PendingReview from "./PendingReview";
import { formatAgencyDate } from "../../data/agencyTime";
import { ALL_AGENCIES, agencyCounts, filterAgencies, type AgencyFilter, type AgencyView, type KindFilter } from "./operatorNav";
import { useAgencies } from "./useAgencies";
import "./operator.css";

const STATUS_LABEL = { active: "Active", pending: "Waiting", rejected: "Rejected", suspended: "Suspended" } as const;
const KIND_LABEL = { customer: "Customer", demo: "Demo", internal: "Complyrer's own" } as const;

export default function OperatorAgencies({
  initialView,
  onOpenSettings,
  onSaved,
}: {
  initialView?: AgencyView | null;
  onOpenSettings: (agencyId: string) => void;
  onSaved: (message: string) => void;
}) {
  const { agencies, error, load, review, setAccess } = useAgencies(onSaved);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AgencyFilter>(initialView?.status ?? "all");
  const [kind, setKind] = useState<KindFilter>(initialView?.kind ?? "all");
  const [added, setAdded] = useState(initialView?.added ?? ALL_AGENCIES.added);
  const [switching, setSwitching] = useState<OperatorAgency | null>(null);
  const [adding, setAdding] = useState(false);
  const counts = agencyCounts(agencies ?? []);
  const rows = filterAgencies(agencies ?? [], query, filter, kind, added);
  const filters: [AgencyFilter, string, number][] = [
    ["all", "All", counts.total],
    ["pending", "Waiting", counts.pending],
    ["active", "Active", counts.active],
    ["suspended", "Suspended", counts.suspended],
    ["rejected", "Rejected", counts.rejected],
  ];
  const kinds: [KindFilter, string][] = [
    ["all", "All types"],
    ["customer", "Customers"],
    ["demo", KIND_LABEL.demo],
    ["internal", KIND_LABEL.internal],
  ];
  return (
    <div className="operator">
      <PageHeading title="Agencies" description="Provider codes are always ALL CAPS.">
        <button className="button primary" type="button" onClick={() => setAdding(true)}>
          <Building2 size={16} aria-hidden /> Set up an agency
        </button>
      </PageHeading>
      {error && (
        <p className="inline-error" role="alert">
          {error}{" "}
          <button className="button" type="button" onClick={() => void load()}>Try again</button>
        </p>
      )}
      <input
        className="op-search"
        type="search"
        aria-label="Search agencies"
        placeholder="Search by name or provider code"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="op-filters" role="group" aria-label="Filter by status">
        {filters.map(([key, label, count]) => (
          <button key={key} type="button" className="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label} {count}
          </button>
        ))}
      </div>
      <div className="op-filters" role="group" aria-label="Filter by type">
        {kinds.map(([key, label]) => (
          <button key={key} type="button" className="button" aria-pressed={kind === key} onClick={() => setKind(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="op-dates" role="group" aria-label="Filter by date added">
        <label className="form-label">
          Added from
          <input type="date" value={added.from} max={added.to || undefined} onChange={(e) => setAdded({ ...added, from: e.target.value })} />
        </label>
        <label className="form-label">
          Added through
          <input type="date" value={added.to} min={added.from || undefined} onChange={(e) => setAdded({ ...added, to: e.target.value })} />
        </label>
        {(added.from || added.to) && (
          <button className="button" type="button" onClick={() => setAdded(ALL_AGENCIES.added)}>Clear dates</button>
        )}
      </div>
      <section className="panel" aria-label="Agency list">
        {!agencies && !error && <p className="muted" role="status">Loading agencies…</p>}
        {agencies && rows.length === 0 && <p className="muted">No agencies match.</p>}
        <ul className="op-list">
          {rows.map((agency) =>
            agency.status === "pending" ? (
              <li key={agency.id}>
                <PendingReview agencies={[agency]} onReview={review} onStale={() => void load()} />
              </li>
            ) : (
              <li key={agency.id} className="op-row">
                <span className="op-row-main">
                  <strong>{agency.name}</strong>
                  <small>
                    {agency.agencyCode} · {agency.stateCode} ·{" "}
                    {agency.provisionedBy === "platform" ? "Set up by Complyrer" : "Signed up"}
                    {agency.createdAt && ` ${formatAgencyDate(agency.createdAt, { year: true })}`}
                  </small>
                  {agency.kind !== "customer" && <small>{KIND_LABEL[agency.kind]}, not counted as a customer</small>}
                </span>
                <span className="op-row-actions">
                  <Badge status={STATUS_LABEL[agency.status]} />
                  {agency.status === "active" && (
                    <button
                      className="button"
                      type="button"
                      aria-label={`Settings for ${agency.name}`}
                      onClick={() => onOpenSettings(agency.id)}
                    >
                      <Settings size={16} aria-hidden /> Settings
                    </button>
                  )}
                  {agency.kind !== "internal" && agency.status !== "rejected" && (
                    <button
                      className="button"
                      type="button"
                      aria-label={`${agency.status === "suspended" ? "Reactivate" : "Suspend"} ${agency.name}`}
                      onClick={() => setSwitching(agency)}
                    >
                      {agency.status === "suspended"
                        ? <><Play size={16} aria-hidden /> Reactivate</>
                        : <><Pause size={16} aria-hidden /> Suspend</>}
                    </button>
                  )}
                </span>
              </li>
            ),
          )}
        </ul>
      </section>
      {switching && (
        <AgencyReviewDialog
          agency={switching}
          step={switching.status === "suspended" ? "reactivate" : "suspend"}
          onSave={(reason) => setAccess(switching, switching.status === "suspended" ? "active" : "suspended", reason)}
          onClose={(tried) => {
            setSwitching(null);
            if (tried) void load();
          }}
        />
      )}
      {adding && (
        <Modal title="Set up an agency for a provider" onClose={() => setAdding(false)}>
          <AgencySetupForm
            onSaved={(message) => {
              onSaved(message);
              void load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
