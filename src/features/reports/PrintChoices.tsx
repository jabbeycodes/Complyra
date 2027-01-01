/**
 * T691 — "Print for": the home, Individual and month, chosen once and used by
 * every report on the page. Each report can still be changed on its own.
 */
import type { WorkspaceView } from "../../data/localApi";
import type { PrintFields } from "../../data/printChoices";
import { personLabel } from "../../components/personLabel";


export default function PrintChoices({ workspace, value, onChange, onClear, maxMonth }: {
  workspace: WorkspaceView;
  /** "" in a field leaves each report on its own. */
  value: PrintFields;
  onChange: (patch: Partial<PrintFields>) => void;
  /** Given only while there is something to clear. */
  onClear?: () => void;
  maxMonth: string;
}) {
  const people = workspace.individuals.filter((person) => !value.siteId || person.siteId === value.siteId);
  return (
    <section className="panel print-choices" aria-labelledby="print-choices-heading">
      <h2 id="print-choices-heading">Print for</h2>
      <p>Choose once. Every report that asks for a home, Individual or month follows, and you can still change any one of them. Your choices stay until you clear them or sign out.</p>
      <div className="print-choices-row">
        <label>
          Home for all reports
          <select value={value.siteId} onChange={(event) => onChange({ siteId: event.target.value })}>
            <option value="">Choose in each report</option>
            {workspace.sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <label>
          Individual for all reports
          <select
            value={value.individualId}
            onChange={(event) => onChange({ individualId: event.target.value })}
          >
            <option value="">Choose in each report</option>
            {people.map((person) => <option key={person.id} value={person.id}>{personLabel(person, people)}</option>)}
          </select>
        </label>
        <label>
          Month for all reports
          <input type="month" value={value.monthKey || maxMonth} max={maxMonth}
            onChange={(event) => { if (event.target.value) onChange({ monthKey: event.target.value }); }} />
        </label>
      </div>
      {onClear && <button type="button" className="button print-choices-clear" onClick={onClear}>Clear choices</button>}
    </section>
  );
}
