import { CalendarClock, CalendarDays, TimerOff } from "lucide-react";
import type { Plan } from "../../domain";
import { centralTodayIso } from "../../data/menuRecords";
import { expiryNote } from "./documentRecords";
import "./chartDocuments.css";

const icons = { none: CalendarDays, soon: CalendarClock, expired: TimerOff };

/** T785: when a document expires, in words with an icon, or that no date is recorded. */
export default function ExpiryNote({ plan }: { plan: Plan }) {
  const note = expiryNote(plan, centralTodayIso());
  if (!note) return <span className="document-expiry">Expiry date not recorded</span>;
  const Icon = icons[note.tone];
  return (
    <span className={`document-expiry ${note.tone}`}>
      <Icon size={16} aria-hidden="true" />
      <span>{note.text}{plan.expiresFrom === "chart" && <small>Plan end date on the chart</small>}</span>
    </span>
  );
}
