/**
 * InsightChip — one person's indicator (overdue / due soon / on track),
 * always icon + text, never color alone. While the inputs are still
 * loading the chip says so and shows no verdict (T43 consistency rule).
 */
import { CircleAlert, CircleCheck, Clock3, LoaderCircle } from "lucide-react";
import { insightText, type PersonInsight } from "./workItems";
import "./dashboards.css";

export default function InsightChip({ insight }: { insight: PersonInsight | null }) {
  if (!insight) {
    return (
      <span className="insight-chip tone-loading">
        <LoaderCircle size={13} aria-hidden="true" /> Checking
      </span>
    );
  }
  const Icon = insight.tone === "overdue" ? CircleAlert : insight.tone === "dueSoon" ? Clock3 : CircleCheck;
  return (
    <span className={`insight-chip tone-${insight.tone}`} title={insight.top ?? undefined}>
      <Icon size={13} aria-hidden="true" /> {insightText(insight)}
    </span>
  );
}
