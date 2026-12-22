/**
 * T697: after a PCSP review, what is on the chart now and what a person
 * still has to do, each with a way to do it. Nothing reads "Added" here
 * unless the chart holds it.
 */
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3 } from "lucide-react";
import { formatDateLong } from "../../components";
import { useData } from "../../data/DataProvider";
import type { IspConfigurationView } from "../../data/ispConfiguration";
import { coverFieldsToEnter } from "../../data/planPlacement";
import type { IndividualProfile } from "../../data/planStack";
import type { PcspExtraction, TrackableItem } from "./documents";
import "./planChartStatus.css";

export interface PlanChartRow {
  key: string;
  state: "done" | "needs" | "waiting";
  label: string;
  detail: string;
  action?: "place" | "dates" | "chart";
  /** Chart section the row's link opens. */
  section?: string;
}

const STATE_WORDS = { done: "On the chart", needs: "Needs you", waiting: "Not finished" } as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Items added before T697 that never reached the chart. */
export function itemsNotOnChart(extraction: Pick<PcspExtraction, "items">): TrackableItem[] {
  return extraction.items.filter((item) => item.distribution?.state === "confirmed_only");
}

/** Pure: the rows, in the order a reviewer works through them. */
export function planChartRows(input: {
  extraction: Pick<PcspExtraction, "items" | "structured" | "status">;
  profile: IndividualProfile | null;
  /** The upload's ISP data; undefined while it loads or when it could not be read. */
  config: Pick<IspConfigurationView, "isDraft" | "published" | "program"> | null | undefined;
}): PlanChartRow[] {
  const { extraction, profile, config } = input;
  const items = extraction.items;
  const added = items.filter((item) => item.status === "activated");
  const rows: PlanChartRow[] = [];

  const open = items.filter((item) => item.status === "proposed").length;
  if (open > 0) {
    rows.push({ key: "open", state: "waiting", label: "Items still to review", detail: `${plural(open, "item has", "items have")} no answer yet. Tap Add or Decline below.` });
  }

  for (const [kind, label, section, one, many] of [
    ["diagnosis", "Diagnoses", "chart-diagnoses", "diagnosis", "diagnoses"],
    ["allergy", "Allergies", "chart-appointments", "allergy", "allergies"],
  ] as const) {
    const mine = added.filter((item) => item.kind === kind);
    if (mine.length === 0) continue;
    const missing = mine.filter((item) => item.distribution?.state === "confirmed_only").length;
    const on = mine.filter((item) => ["placed", "already_on_chart"].includes(item.distribution?.state ?? "")).length;
    if (missing > 0) {
      rows.push({ key: kind, state: "needs", label, action: "place", section, detail: `${plural(missing, one, many)} from this plan ${missing === 1 ? "is" : "are"} not on the chart yet.` });
    } else if (on > 0) {
      rows.push({ key: kind, state: "done", label, action: "chart", section, detail: `${plural(on, one, many)} from this plan ${on === 1 ? "is" : "are"} on the chart.` });
    }
  }

  const start = extraction.structured.planStartDate.value;
  const end = extraction.structured.planEndDate.value;
  if (profile) {
    const said = [start && `start ${formatDateLong(start)}`, end && `end ${formatDateLong(end)}`].filter(Boolean).join(", ");
    const blank = (start && !profile.implementationStart.trim()) || (end && !profile.implementationEnd.trim());
    const differs = (start && profile.implementationStart.trim() && profile.implementationStart !== start)
      || (end && profile.implementationEnd.trim() && profile.implementationEnd !== end);
    if (!start || !end) {
      rows.push({ key: "dates", state: "needs", label: "Plan dates", action: blank && extraction.status === "approved" ? "dates" : "chart", section: "chart-cover-page", detail: `The document does not state the plan’s ${!start && !end ? "start or end date" : !start ? "start date" : "end date"}. ${said ? `It says ${said}. ` : ""}Enter what is missing on the cover page.` });
    } else if (blank) {
      rows.push({ key: "dates", state: "needs", label: "Plan dates", ...(extraction.status === "approved" ? { action: "dates" as const } : {}), detail: extraction.status === "approved" ? `The plan says ${said}. The cover page is missing a date.` : `The plan says ${said}. Approving fills in the cover page.` });
    } else if (differs) {
      rows.push({ key: "dates", state: "needs", label: "Plan dates", action: "chart", section: "chart-cover-page", detail: `The plan says ${said}. The cover page has different dates. Check which are right.` });
    } else {
      rows.push({ key: "dates", state: "done", label: "Plan dates", detail: `Cover page: ${said}.` });
    }
  }

  if (config) {
    const tasks = plural(config.program.tasks.length, "task", "tasks");
    rows.push(config.isDraft
      ? { key: "isp", state: "needs", label: "Daily plan tasks", detail: `${tasks} in a draft${config.published ? ", on top of the published version" : ". Staff cannot see them yet"}. Publish them in Step 2 below.` }
      : { key: "isp", state: "done", label: "Daily plan tasks", action: "chart", section: "chart-shift-notes", detail: `${tasks} published to staff.` });
  }

  const drafts = added.filter((item) => item.kind === "medication" && item.distribution?.state === "placed").length;
  if (drafts > 0) {
    rows.push({ key: "medication", state: "needs", label: "Medications", action: "chart", section: "chart-meds", detail: `${plural(drafts, "draft order was", "draft orders were")} made from this plan. A nurse or program manager checks and activates each one.` });
  }
  const training = added.filter((item) => item.kind === "training_requirement").length;
  if (training > 0) {
    rows.push({ key: "training", state: "needs", label: "Staff training", detail: `${plural(training, "topic is", "topics are")} named in this plan. Assign ${training === 1 ? "it" : "them"} to staff in Training.` });
  }
  const cover = profile ? coverFieldsToEnter(profile) : [];
  if (cover.length > 0) {
    rows.push({ key: "cover", state: "needs", label: "Cover page", action: "chart", section: "chart-cover-page", detail: `Not filled in from the PCSP. Enter by hand: ${cover.join(", ")}.` });
  }
  return rows;
}

export default function PlanChartStatus({
  extraction, profile, version, busy, canReview, onPlaceAll, onUseDates, onOpenChart,
}: {
  extraction: PcspExtraction;
  profile: IndividualProfile | null;
  /** Changes after each Add or undo, so the ISP data row reloads. */
  version: number;
  busy: boolean;
  canReview: boolean;
  onPlaceAll: (items: TrackableItem[]) => void;
  onUseDates: () => void;
  onOpenChart?: (sectionId?: string) => void;
}) {
  const { api } = useData();
  const [config, setConfig] = useState<IspConfigurationView | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api.getIspConfiguration(extraction.uploadId).then(
      (next) => { if (live) setConfig(next); },
      () => { if (live) setConfig(undefined); },
    );
    return () => { live = false; };
  }, [api, extraction.uploadId, version]);

  const rows = planChartRows({ extraction, profile, config });
  const missing = itemsNotOnChart(extraction);

  function action(row: PlanChartRow): ReactNode {
    if (row.action === "place" && canReview) {
      const mine = missing.filter((item) => item.kind === row.key);
      return (
        <button type="button" className="button primary" disabled={busy} onClick={() => onPlaceAll(mine)}>
          {mine.length === 1 ? "Put it on the chart" : `Put all ${mine.length} on the chart`}
        </button>
      );
    }
    if (row.action === "dates" && canReview) {
      return <button type="button" className="button primary" disabled={busy} onClick={onUseDates}>Use the plan’s dates</button>;
    }
    if (row.action && onOpenChart) {
      return (
        <button type="button" className="button" aria-label={`Open the chart at ${row.label}`} onClick={() => onOpenChart(row.section)}>
          Open chart <ArrowRight size={16} aria-hidden="true" />
        </button>
      );
    }
    return null;
  }

  return (
    <section className="panel plan-chart" aria-labelledby="plan-chart-heading" style={{ marginTop: 16 }}>
      <div className="panel-heading">
        <h2 id="plan-chart-heading">What is on {extraction.individualName}’s chart</h2>
        <p>From this PCSP. Anything marked Needs you is not finished.</p>
      </div>
      <ul className="plan-chart-list">
        {rows.map((row) => {
          const Icon = row.state === "done" ? CheckCircle2 : row.state === "needs" ? AlertTriangle : Clock3;
          return (
            <li key={row.key} data-state={row.state}>
              <div className="plan-chart-main">
                <strong>{row.label}</strong>
                <span className="plan-chart-state"><Icon size={16} aria-hidden="true" /> {STATE_WORDS[row.state]}</span>
                <span>{row.detail}</span>
              </div>
              {action(row)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
