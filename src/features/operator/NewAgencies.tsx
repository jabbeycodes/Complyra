/** When customer agencies joined, and how much their people use Complyrer. Each number opens the agencies behind it. */
import { useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { agencyTrend, presetRanges, rangeProblem, type TrendStep } from "../../data/operatorTrend";
import type { OperatorAgency } from "../../data/types";
import type { AgencyView } from "./operatorNav";

const agencies = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "agency" : "agencies"}`;

export default function NewAgencies({
  customers,
  onOpenAgencies,
}: {
  customers: OperatorAgency[];
  onOpenAgencies: (view: AgencyView) => void;
}) {
  const { api } = useData();
  const today = centralTodayIso();
  const presets = presetRanges(today);
  const [range, setRange] = useState(presets[0].range);
  const [activity, setActivity] = useState<Record<string, number> | null>(null);
  const [activityError, setActivityError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const problem = rangeProblem(range);
  const trend = useMemo(() => agencyTrend(customers, range), [customers, range]);
  const joined = trend.steps.filter((step) => step.added > 0);

  useEffect(() => {
    let cancelled = false;
    setActivity(null);
    setActivityError("");
    if (problem) return;
    api.operatorAgencyActivity(range).then(
      (counts) => !cancelled && setActivity(counts),
      (err) => !cancelled && setActivityError(err instanceof Error ? err.message : "Could not load agency activity."),
    );
    return () => {
      cancelled = true;
    };
  }, [api, range, problem, attempt]);

  const used = activity ? customers.filter((a) => activity[a.id]) : [];
  const actions = used.reduce((sum, a) => sum + activity![a.id], 0);
  const open = (from: string, to: string) => onOpenAgencies({ status: "all", kind: "customer", added: { from, to } });

  return (
    <section className="panel op-trend" aria-label="New agencies">
      <h2>New agencies</h2>
      <div className="op-filters" role="group" aria-label="Period">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="button"
            aria-pressed={preset.range.from === range.from && preset.range.to === range.to}
            onClick={() => setRange(preset.range)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <div className="op-dates" role="group" aria-label="Dates">
        <label className="form-label">
          From
          <input type="date" value={range.from} max={today} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        </label>
        <label className="form-label">
          Through
          <input type="date" value={range.to} max={today} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </label>
      </div>
      {problem ? (
        <p className="inline-error" role="alert">{problem}</p>
      ) : (
        <>
          <p role="status">
            <strong>{agencies(trend.added)}</strong> joined in this period, {trend.total.toLocaleString("en-US")} in total by the end of it.
          </p>
          {trend.total > 0 && (
            <div className="op-charts">
              <Bars title="Joined" steps={trend.steps} value={(step) => step.added} />
              <Bars title="In total" steps={trend.steps} value={(step) => step.total} />
            </div>
          )}
          {joined.length > 0 && (
            <ul className="op-list" aria-label="Dates agencies joined">
              {joined.map((step) => (
                <li key={step.from}>
                  <button type="button" className="op-row op-link" onClick={() => open(step.from, step.to)}>
                    <span className="op-row-main">
                      <strong>{step.label}</strong>
                      <small>{agencies(step.added)} joined, {step.total.toLocaleString("en-US")} in total</small>
                    </span>
                    <ChevronRight size={18} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            Counts every customer that signed up or was set up, including any waiting, rejected or suspended.
            {trend.undated > 0 && ` ${agencies(trend.undated)} with no recorded date ${trend.undated === 1 ? "is" : "are"} left out.`}
          </p>
          <h3>Use in this period</h3>
          {activityError ? (
            <p className="inline-error" role="alert">
              {activityError}{" "}
              <button className="button" type="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </p>
          ) : !activity ? (
            <p className="muted">Loading activity…</p>
          ) : actions === 0 ? (
            <p>No actions recorded by customers.</p>
          ) : (
            <p>
              <strong>{actions.toLocaleString("en-US")}</strong> {actions === 1 ? "action" : "actions"} recorded by people at {agencies(used.length)}.
            </p>
          )}
          <p className="muted">From each agency&apos;s activity log, which does not record everything people do. Your own actions are left out.</p>
        </>
      )}
    </section>
  );
}

/** One measure over time. The list below it holds the same numbers, so this is a picture of them. */
function Bars({ title, steps, value }: { title: string; steps: TrendStep[]; value: (step: TrendStep) => number }) {
  const most = Math.max(...steps.map(value));
  const first = steps[0].label;
  const last = steps[steps.length - 1].label;
  return (
    <figure className="op-chart">
      <figcaption>{title}</figcaption>
      <div className="op-chart-top" aria-hidden>{most.toLocaleString("en-US")}</div>
      <div className="op-bars" role="img" aria-label={`${title}, ${first} to ${last}. Highest: ${most.toLocaleString("en-US")}.`}>
        {steps.map((step) => (
          <span key={step.from} title={`${step.label}: ${value(step).toLocaleString("en-US")}`}>
            {value(step) > 0 && <i style={{ height: `${(value(step) / most) * 100}%` }} />}
          </span>
        ))}
      </div>
      <div className="op-chart-ends" aria-hidden><span>{first}</span>{last !== first && <span>{last}</span>}</div>
    </figure>
  );
}
