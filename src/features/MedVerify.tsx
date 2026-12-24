/**
 * T746: what staff check before they record a dose, shared by the phone MAR
 * and the chart MAR. Words come from data/medVerify, so both say the same.
 */
import type { ReactNode } from "react";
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

/** Dose, route, (time) and directions as labelled rows. */
export function MedFacts({ med, time }: { med: MedFactSource; time?: string }) {
  const [dose, route, directions] = medFacts(med);
  const rows: { label: string; value: ReactNode; missing?: boolean }[] = [dose, route];
  if (time) rows.push({ label: "Scheduled time", value: time });
  rows.push(directions);
  return (
    <dl className="med-facts">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd className={row.missing ? "is-missing" : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
