import { AlertCircle, CheckCircle2 } from "lucide-react";
import { emergencySheetGaps, type EmergencySheetFacts } from "../../data/emergencySheet";
import type { WorkspaceView } from "../../data/localApi";
import type { IndividualProfile } from "../../data/planStack";
import { emergencySheetSource } from "./loadEmergencySheet";
import "./emergencySheet.css";

/** What the emergency sheet will be missing, said before it is printed. */
export default function EmergencySheetGaps({ profile, facts }: { profile: IndividualProfile; facts: EmergencySheetFacts }) {
  const gaps = emergencySheetGaps(profile, facts);
  return (
    <p className="emergency-sheet-state">
      {gaps.length ? <AlertCircle size={20} aria-hidden="true" /> : <CheckCircle2 size={20} aria-hidden="true" />}
      <span>{gaps.length ? <><strong>Not recorded yet:</strong> {gaps.join("; ")}.</> : "Everything on this sheet is recorded."}</span>
    </p>
  );
}

/** T725: the same words for the Individual picked in the Report Library. */
export function EmergencySheetGapsFor({ workspace, individualId }: { workspace: WorkspaceView; individualId: string }) {
  const source = emergencySheetSource(workspace, individualId);
  return source && <EmergencySheetGaps profile={source.profile} facts={source.facts} />;
}
