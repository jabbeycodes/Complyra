/**
 * T691 — "Print for": the home, Individual and month, chosen once and used by
 * every report on the page. Each report can still be changed on its own.
 */
import type { WorkspaceView } from "../../data/localApi";

export interface SharedChoices {
  /** "" leaves each report on its own home. */
  siteId: string;
  individualId: string;
  monthKey: string;
}

export default function PrintChoices({ workspace, value, onChange, maxMonth }: {
  workspace: WorkspaceView;
  value: SharedChoices;
  onChange: (next: SharedChoices) => void;
  maxMonth: string;
}) {
  const people = workspace.individuals.filter((person) => !value.siteId || person.siteId === value.siteId);
  return (
    <section className="panel print-choices" aria-labelledby="print-choices-heading">
      <h2 id="print-choices-heading">Print for</h2>
      <p>Choose once. Every report that asks for a home, Individual or month follows, and you can still change any one of them.</p>
      <div className="print-choices-row">
        <label>
          Home for all reports
          <select value={value.siteId} onChange={(event) => onChange({ ...value, siteId: event.target.value, individualId: "" })}>
            <option value="">Choose in each report</option>
            {workspace.sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <label>
          Individual for all reports
          <select
            value={value.individualId}
            onChange={(event) => {
              const person = workspace.individuals.find((row) => row.id === event.target.value);
              onChange({ ...value, individualId: event.target.value, siteId: person?.siteId ?? value.siteId });
            }}
          >
            <option value="">Choose in each report</option>
            {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        <label>
          Month for all reports
          <input type="month" value={value.monthKey} max={maxMonth}
            onChange={(event) => { if (event.target.value) onChange({ ...value, monthKey: event.target.value }); }} />
        </label>
      </div>
    </section>
  );
}
