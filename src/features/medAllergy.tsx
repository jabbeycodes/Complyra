/**
 * A medication that matches an allergy on the chart, said the same way on the
 * board, the on-hand list, the orders card and both MARs. Nobody having
 * reviewed it reads "Do not give"; an RN's recorded override reads "Reviewed".
 */
import { ShieldAlert } from "lucide-react";
import { confirmDialog, type ConfirmDialogOptions } from "../components/ConfirmDialog";
import { isAllergyConflictError, mustNotGive, type MedAllergyAlert } from "../data/medicationAllergy";

type Flagged = { allergyAlert?: MedAllergyAlert | null };
type Confirm = (options: ConfirmDialogOptions) => Promise<boolean>;

export function MedAllergyFlag({
  med,
  next = "Hold the dose and call the nurse. An RN must review this medication before it is given.",
}: {
  med: Flagged;
  /** What the reader should do about an unreviewed conflict. */
  next?: string;
}) {
  const alert = med.allergyAlert;
  if (!alert) return null;
  if (alert.review) {
    return (
      <p className="med-allergy-override">
        <ShieldAlert size={16} aria-hidden="true" />
        <span>
          Allergy on the chart: {alert.allergens.join(", ")}. Reviewed by {alert.review.byName || "an RN"}:{" "}
          {alert.review.reason}
        </span>
      </p>
    );
  }
  return (
    <div className="med-allergy-alert" role="alert">
      <ShieldAlert size={20} aria-hidden="true" />
      <div>
        <p className="med-allergy-alert-title">Do not give: allergy on the chart</p>
        <ul>
          {alert.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
        <p>{next}</p>
      </div>
    </div>
  );
}

/** The same fact on one line, for list rows and buttons, which may not hold a block. */
export function MedAllergyTag({ med }: { med: Flagged }) {
  if (!med.allergyAlert) return null;
  const names = med.allergyAlert.allergens.join(", ");
  return (
    <span className="med-allergy-tag">
      <ShieldAlert size={16} aria-hidden="true" />{" "}
      {mustNotGive(med) ? `Do not give: allergic to ${names}` : `Allergy to ${names}: reviewed by an RN`}
    </span>
  );
}

/**
 * Before a dose is recorded as given. An unreviewed allergy asks whether the
 * dose was really given, so the record stays true but is never one routine tap.
 */
export async function confirmGiven(med: Flagged | undefined, confirm: Confirm = confirmDialog): Promise<boolean> {
  if (!med || !mustNotGive(med)) return true;
  return confirm({
    title: "Do not give this medication",
    body: "It matches an allergy on the chart. If it has not been given, hold it and call the nurse. Record Given only if the dose was already taken, and call the nurse now.",
    points: med.allergyAlert!.messages,
    confirmLabel: "It was already given",
    cancelLabel: "Go back",
  });
}

/** Saves the allergy list, asking first when it matches a medication on the MAR. False when nothing was saved. */
export async function saveCheckingMedications(
  save: (confirmedMedicationIds?: string[]) => Promise<void>,
  confirm: Confirm = confirmDialog,
): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (err) {
    if (!isAllergyConflictError(err) || err.stage !== "allergy") throw err;
    const confirmed = await confirm({
      title: "This allergy matches an active medication",
      body: "Do not give the medication. Call the nurse or prescriber now. Saving the allergy marks the medication do not give for everyone until an RN reviews it.",
      points: err.conflicts.map((conflict) => conflict.message),
      confirmLabel: "Save the allergy",
      cancelLabel: "Go back",
    });
    if (!confirmed) return false;
    await save([...new Set(err.conflicts.map((conflict) => conflict.medicationId!))]);
    return true;
  }
}
