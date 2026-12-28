import { qaScoreSlices } from "../../components/scoreSlices";
import type { QaScore } from "../../data/qaAudit";
import ReadinessDonut from "../personalCompliance/ReadinessDonut";

/** A QA audit's score on the shared ring. Draws nothing until an item is scored. */
export default function QaScoreDonut({ score, label }: { score: QaScore; label: string }) {
  if (score.pct === null) return null;
  return (
    <ReadinessDonut
      segments={qaScoreSlices(score)}
      total={score.pass + score.fail}
      size={132}
      label={`${label} ${score.pct}%`}
      center={{ value: `${score.pct}%`, label: "passed" }}
    />
  );
}
