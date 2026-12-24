import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import type { EmergencySheetFacts } from "../../data/emergencySheet";
import type { IndividualProfile } from "../../data/planStack";
import EmergencySheetGaps from "./EmergencySheetGaps";
import "./emergencySheet.css";

/** T689: the emergency sheet on the chart Overview, with what it will be missing said before it is printed. */
export default function EmergencySheetCard({ profile, facts, load }: {
  profile: IndividualProfile;
  facts: EmergencySheetFacts;
  load: () => Promise<{ name: string; blob: Blob }>;
}) {
  return (
    <section className="emergency-sheet" aria-labelledby="emergency-sheet-heading">
      <h3 id="emergency-sheet-heading">Emergency sheet</h3>
      <p>One or two pages for 911, the hospital or a trip out.</p>
      <EmergencySheetGaps profile={profile} facts={facts} />
      <div className="print-download-row clear-of-nav">
        <PrintDownloadButtons what="emergency sheet" load={load} />
      </div>
    </section>
  );
}
