/**
 * T746: what staff check before they record a dose, shared by the phone MAR
 * and the chart MAR. Words come from data/medVerify, so both say the same.
 */
import { TriangleAlert } from "lucide-react";
import { allergyStatement, medFacts, type MedFactSource } from "../data/medVerify";
import type { IndividualProfile } from "../data/planStack";
import "./medVerify.css";

/** The allergy warning: always shown, always in words, never colour alone. */
export function AllergyLine({
  profile,
}: {
  profile?: Pick<IndividualProfile, "allergies" | "allergiesStamp"> | null;
}) {
  const { state, text } = allergyStatement(profile);
  return (
    <p className={`allergy-line is-${state}`}>
      {state !== "none" && <TriangleAlert size={18} aria-hidden="true" />}
      <span>{text}</span>
    </p>
  );
}

/** Dose, route, (time) and directions, in the order staff check them. */
function factRows(med: MedFactSource, time?: string): { label: string; value: string; missing?: boolean }[] {
  const [dose, route, directions] = medFacts(med);
  return [dose, route, ...(time ? [{ label: "Scheduled time", value: time }] : []), directions];
}

/** The facts as labelled rows. */
export function MedFacts({ med, time }: { med: MedFactSource; time?: string }) {
  return (
    <dl className="med-facts">
      {factRows(med, time).map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd className={row.missing ? "is-missing" : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * T757: the same labelled rows inside a pass card or medication row. Those are
 * buttons, which may not hold a list; the spaces keep label and value apart
 * where the row is read out as one name.
 */
export function MedFactLines({ med, time }: { med: MedFactSource; time?: string }) {
  return (
    <span className="med-facts">
      {factRows(med, time).map((row) => (
        <span key={row.label} className="med-fact">
          <span className="med-fact-label">{row.label}</span>{" "}
          <span className={row.missing ? "med-fact-value is-missing" : "med-fact-value"}>{row.value}</span>{" "}
        </span>
      ))}
    </span>
  );
}
