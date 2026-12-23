import { AlertCircle, CheckCircle2 } from "lucide-react";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { emergencySheetGaps, type EmergencySheetFacts } from "../../data/emergencySheet";
import type { IndividualProfile } from "../../data/planStack";
import "./emergencySheet.css";

/** T689: the emergency sheet on the chart Overview, with what it will be missing said before it is printed. */
export default function EmergencySheetCard({ profile, facts, load }: {
  profile: IndividualProfile;
  facts: EmergencySheetFacts;
  load: () => Promise<{ name: string; blob: Blob }>;
}) {
  const gaps = emergencySheetGaps(profile, facts);
  return (
    <section className="emergency-sheet" aria-labelledby="emergency-sheet-heading">
      <h3 id="emergency-sheet-heading">Emergency sheet</h3>
      <p>One or two pages for 911, the hospital or a trip out.</p>
      <p className="emergency-sheet-state">
        {gaps.length ? <AlertCircle size={20} aria-hidden="true" /> : <CheckCircle2 size={20} aria-hidden="true" />}
        <span>{gaps.length ? <><strong>Not recorded yet:</strong> {gaps.join("; ")}.</> : "Everything on this sheet is recorded."}</span>
      </p>
      <div className="print-download-row clear-of-nav">
        <PrintDownloadButtons what="emergency sheet" load={load} />
      </div>
    </section>
  );
}
