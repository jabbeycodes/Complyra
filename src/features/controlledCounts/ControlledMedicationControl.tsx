import { useState } from "react";
import { canManageControlledCounts, canRemoveFromControlledCount } from "../../data/controlledCounts";

/** On the chart's Medication board: put a medication on the shift count, or take it off with a reason. */
export default function ControlledMedicationControl({
  controlled,
  roleKey,
  onChange,
}: {
  controlled: boolean;
  roleKey: string;
  onChange: (controlled: boolean, reason?: string) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  if (!controlled) {
    return canManageControlledCounts(roleKey) ? (
      <button type="button" className="button" onClick={() => onChange(true)}>
        Mark controlled, count every shift
      </button>
    ) : null;
  }
  if (!canRemoveFromControlledCount(roleKey)) return null;
  if (!removing) {
    return (
      <button type="button" className="button" onClick={() => setRemoving(true)}>
        Take off the controlled count
      </button>
    );
  }
  return (
    <form
      className="renewal-upload"
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason.trim()) return;
        onChange(false, reason.trim());
        setRemoving(false);
        setReason("");
      }}
    >
      <label>
        Why does it no longer need a count?
        <input value={reason} autoFocus onChange={(event) => setReason(event.target.value)} />
      </label>
      <button type="submit" className="button" disabled={!reason.trim()}>Take off the count</button>
      <button type="button" className="button" onClick={() => setRemoving(false)}>Cancel</button>
    </form>
  );
}
