import { useEffect, useState } from "react";
import { formatPillCount } from "../mobile/medcount";
import { CountUnknownForm } from "./CountUnknownForm";

/**
 * The count-entry form for one medication ("Record delivery count"). It
 * lives here so the chart Medication board and the Supply forecast card
 * render the same form (T550: the forecast page had no way to add supply).
 * T833: Cancel drops what was typed and writes nothing.
 */
export function DeliveryForm({
  defaultRemaining,
  defaultPerDay,
  scheduled,
  expectedPills,
  onSave,
  onMarkUnknown,
  onCancel,
}: {
  /** The on-hand figure (countEntryPrefill); null = no figure yet → empty box. */
  defaultRemaining: number | null;
  defaultPerDay: number;
  scheduled: boolean;
  /** The countdown's expected on-hand figure; a count that differs from
   * it must carry a variance note (the API refuses it otherwise). */
  expectedPills: number | null;
  onSave: (remaining: number, perDay: number, varianceReason: string) => unknown;
  /** Offers "Count is unknown"; leave out when it is already marked. */
  onMarkUnknown?: (reason: string) => unknown;
  /** Closes the form. Leave out where it is always open: Cancel then puts the figures back. */
  onCancel?: () => void;
}) {
  const seed = defaultRemaining === null ? "" : formatPillCount(defaultRemaining);
  const [remaining, setRemaining] = useState(seed);
  // Wave 4C (batch 311): the box was seeded once, on the first render —
  // before the countdown had loaded — so it kept the stored row's figure
  // (the projection-like 18 / 5) while the headline said 28 / 10. Until
  // the user types, the box follows the on-hand figure.
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (!edited) setRemaining(seed);
  }, [seed, edited]);
  const perDayOnFile = String(defaultPerDay || 1);
  const [perDay, setPerDay] = useState(perDayOnFile);
  const [varianceReason, setVarianceReason] = useState("");
  // A count already on its way cannot be cancelled.
  const [saving, setSaving] = useState(false);
  const differs =
    expectedPills !== null &&
    remaining.trim() !== "" &&
    Number(remaining) !== expectedPills;
  return (
    <>
    <form
      className="renewal-upload"
      onSubmit={async (e) => {
        e.preventDefault();
        // An empty box (no on-hand figure yet) is not a count of zero.
        if (remaining.trim() === "" || saving) return;
        // After a save the reloaded on-hand figure re-seeds the box.
        setEdited(false);
        setSaving(true);
        try {
          await onSave(
            Number(remaining),
            scheduled ? Number(perDay) : 0,
            differs ? varianceReason : "",
          );
        } finally {
          setSaving(false);
        }
      }}
    >
      <label>
        Pills remaining
        <input
          type="number"
          min="0"
          required
          value={remaining}
          onChange={(e) => {
            setEdited(true);
            setRemaining(e.target.value);
          }}
        />
      </label>
      {expectedPills !== null && (
        <p className="muted">
          {defaultRemaining === null
            ? `Last known on hand: ${formatPillCount(expectedPills)} pills. If your count differs, say why.`
            : `Expected on hand: ${formatPillCount(expectedPills)} pills`}
        </p>
      )}
      {differs && (
        <label>
          Count variance — why the count differs (required)
          <input
            value={varianceReason}
            onChange={(e) => setVarianceReason(e.target.value)}
          />
        </label>
      )}
      {scheduled && (
        <label>
          Pills per day
          <input
            type="number"
            min="1"
            value={perDay}
            onChange={(e) => setPerDay(e.target.value)}
          />
        </label>
      )}
      <div className="chart-actions count-actions">
        <button
          className="button primary"
          type="submit"
          disabled={saving || remaining.trim() === "" || (differs && !varianceReason.trim())}
        >
          Record delivery count
        </button>
        <button
          className="button ghost"
          type="button"
          disabled={saving || (!onCancel && !edited && perDay === perDayOnFile)}
          onClick={() => {
            setEdited(false);
            setRemaining(seed);
            setPerDay(perDayOnFile);
            setVarianceReason("");
            onCancel?.();
          }}
        >
          {onCancel ? "Cancel" : "Cancel changes"}
        </button>
      </div>
    </form>
    {onMarkUnknown && <CountUnknownForm onMark={onMarkUnknown} />}
    </>
  );
}
