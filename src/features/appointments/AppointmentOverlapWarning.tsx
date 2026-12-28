import { AlertOctagon } from "lucide-react";
import { overlapLines, type AppointmentOverlaps } from "../../data/appointmentSafeguards";

/** T687: the clash, said in the form while the time is still being picked. */
export function AppointmentOverlapWarning({ overlaps }: { overlaps: AppointmentOverlaps }) {
  const lines = overlapLines(overlaps);
  return (
    <div className="appointment-overlap" role="status">
      {lines.length > 0 && (
        <div className="appointment-overlap-box">
          <AlertOctagon size={20} aria-hidden="true" />
          <div>
            <strong>Two appointments at the same time</strong>
            {lines.map((line) => <p key={line}>{line}</p>)}
          </div>
        </div>
      )}
    </div>
  );
}
