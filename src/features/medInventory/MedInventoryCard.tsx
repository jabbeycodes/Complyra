import { useCallback, useEffect, useState } from "react";
import { BellRing, History, PackagePlus, Pill, Settings2, TriangleAlert } from "lucide-react";
import { Empty, formatDate } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import {
  medSupplyBadgeLabel,
  medSupplyStatusFromInventory,
} from "../../data/complianceStatus";
import { useData } from "../../data/DataProvider";
import { useDosesSavedElsewhere } from "../../data/savedElsewhere";
import {
  CORRECT_UNKNOWN_COUNT_MESSAGE,
  canLogDoseException,
  canRecordDelivery,
  todayIso,
} from "../../data/chart";
import { DeliveryForm } from "./DeliveryForm";
import { MedAllergyFlag } from "../medAllergy";
import {
  MED_ON_HAND_EXPLANATION,
  countEntryExpected,
  countEntryPrefill,
  countUnknownNote,
  deliveryHistoryLabel,
  doseExceptionKindLabel,
  lastRecordedCount,
  medHasCountOnFile,
  medOnHand,
  medSupplyClaim,
  onHandDaysLeftLabel,
  onHandHeadline,
  recordedCountLabel,
  reorderThresholdFieldLabel,
  reorderThresholdText,
  scheduledRateOutlook,
  staleCountNote,
  unchartedDosesNote,
  unchartedDosesSinceCount,
} from "../../data/medInventory";
import { MED_ADMIN_CLEARANCE_MESSAGE } from "../../data/medClearance";
import { useMedAdminLockState } from "../medAdminLock";
import type {
  DoseExceptionKind,
  MedDoseMark,
  MedInventoryStatus,
  MedInventoryView,
} from "../../data/types";

const STATUS_LABEL: Record<MedInventoryStatus, string> = {
  ok: "Stocked",
  low: "Reorder soon",
  critical: "Reorder now",
  out: "Out of stock",
  unknown: "Needs a count",
};

const EXCEPTION_KINDS: DoseExceptionKind[] = ["refused", "held", "wasted"];

function statusTone(status: MedInventoryStatus) {
  if (status === "out" || status === "critical") return "#b3261e";
  if (status === "low" || status === "unknown") return "#9a6b00";
  return "#2f6b3a";
}

export default function MedInventoryCard({
  individualId,
  personName,
}: {
  individualId: string;
  /**
   * Set on the Supply forecast page, which already states what the figures
   * are once at the top and names each person above their card: the card
   * then drops its repeated heading and "not a MAR" paragraph and names the
   * person in its empty state instead.
   */
  personName?: string;
}) {
  const { api, session, workspace, refresh } = useData();
  const [views, setViews] = useState<MedInventoryView[] | null>(null);
  /** Dose records behind the on-hand counts; null once `views` are in means they could not be read. */
  const [marksRange, setMarksRange] = useState<MedDoseMark[] | null>(null);
  const [error, setError] = useState("");
  const [openMed, setOpenMed] = useState<string | null>(null);
  const [thresholdDrafts, setThresholdDrafts] = useState<Record<string, string>>({});
  const [adjustDrafts, setAdjustDrafts] = useState<
    Record<string, { delta: string; reason: string }>
  >({});
  const [exceptionMed, setExceptionMed] = useState<string | null>(null);
  const [exceptionDraft, setExceptionDraft] = useState<{
    kind: DoseExceptionKind;
    pills: string;
    reason: string;
    occurredOn: string;
  }>({ kind: "refused", pills: "", reason: "", occurredOn: todayIso() });

  // A new Individual starts from "Loading forecast…"; a workspace reload
  // (T527) keeps the forecast on screen until the fresh read lands.
  useEffect(() => {
    setViews(null);
  }, [api, individualId]);

  // T799: the forecast appears whole. The medications and the dose records
  // their on-hand counts need are read together and shown together, so no row
  // stands beside "Loading on-hand count…" waiting for its own figure.
  //
  // The on-hand headline: the countdown (newest count baseline minus
  // the doses actually recorded Given since) is the figure the MAR and
  // the chart board headline, so the forecast leads with it too — and it
  // is the card's ONLY current figure (Wave 4C, batch 311: a second
  // "Projection" count beside it disagreed by the scheduled burn since
  // the last count; sim batches 82–86: the projection charged a day's
  // doses at the day boundary and read as if a dose had been recorded). The
  // range read mirrors MobileMar: from the earliest baseline through
  // today. A failed read names the on-hand count unavailable — never
  // substitute an empty range and invent a count.
  const dosesElsewhere = useDosesSavedElsewhere();
  const readForecast = useCallback(async () => {
    const rows = await api.getMedInventory(individualId);
    const today = todayIso();
    const earliest = rows
      .map((view) => (view.lastCountedOn ?? view.deliveredOn ?? today).slice(0, 10))
      .sort()[0];
    const marks = earliest
      ? await api.getMedDoseMarksInRange(individualId, earliest, today).catch(() => null)
      : [];
    return { rows, marks };
  }, [api, individualId]);
  const showForecast = ({ rows, marks }: Awaited<ReturnType<typeof readForecast>>) => {
    setViews(rows);
    setMarksRange(marks);
  };

  useEffect(() => {
    let live = true;
    readForecast()
      .then((forecast) => {
        if (live) showForecast(forecast);
      })
      .catch((err) => {
        if (live) setError((err as Error).message);
      });
    return () => {
      live = false;
    };
  }, [readForecast, workspace, dosesElsewhere]);

  // Clearance gate: an uncleared DSP keeps the forecast but loses the
  // dose-exception action (the API refuses it too).
  // The lock reason names what still gates (D55: never training hours).
  const medLock = useMedAdminLockState(api, session);
  const medLocked = medLock.locked;
  if (!session) return null;
  const canManage = canRecordDelivery(session.roleKey);
  const roleCanLogException = canLogDoseException(session.roleKey);
  const canLogException = roleCanLogException && !medLocked;

  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
      await refresh();
      showForecast(await readForecast());
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  return (
    <section
      className="chart-widget"
      aria-labelledby={personName ? undefined : "med-inventory-heading"}
      aria-label={personName ? `${personName} supply forecast` : undefined}
    >
      {!personName && (
        <>
          <h2 id="med-inventory-heading">Medication supply forecast</h2>
          <p className="stack-help">
            Pills on hand — <strong>not a medication administration record</strong>.{" "}
            {MED_ON_HAND_EXPLANATION}
          </p>
        </>
      )}
      {error && <p className="form-error">{error}</p>}
      {views === null && !error && <p role="status">Loading forecast…</p>}
      {views !== null && views.length === 0 && (
        <Empty
          title="No medications"
          text={
            personName
              ? `${personName} has no medications on their chart, so there is no supply to forecast.`
              : "No medications are on this chart yet."
          }
        />
      )}
      {views?.map((view) => {
        // Wave 4C: ONE figure — the on-hand countdown (medOnHand), the
        // same one the board, the count-entry prefill and both MARs
        // render. The time-based projection is no longer shown as a
        // current count; the scheduled rate survives only as the
        // future-framed run-out line derived from this figure.
        const today = todayIso();
        const onHand = medOnHand(
          view,
          marksRange,
          today,
          marksRange ? "ready" : "failed",
        );
        const daysLeftText = onHandDaysLeftLabel(onHand);
        const outlook =
          view.kind === "scheduled"
            ? scheduledRateOutlook(onHand, view.dosesPerDay, today)
            : null;
        const depletion =
          onHand.kind === "counted" && view.quantityOnDelivery > 0
            ? Math.max(0, Math.min(100, (onHand.pillsLeft / view.quantityOnDelivery) * 100))
            : 0;
        const expanded = openMed === view.medicationId;
        // A medication with no count on file has no supply figure to
        // project: it must not read "0 pills", "Expired", or "Due soon".
        // The predicate is the shared one (medHasCountOnFile) — the same
        // computed source the chart board and the tallies use.
        const neverCounted = !medHasCountOnFile(view);
        // The last manual count, shown labeled under the on-hand
        // headline (retest batches 286/289/291) — display only.
        const recorded = lastRecordedCount(view);
        // The badge, the status line and the reorder button all read
        // THIS claim: the band implied by the on-hand countdown, never
        // the view's time-based projection status. The projection burns
        // the scheduled rate by calendar time alone, so 16 days after
        // an Oct 31 count it read "out" — an "Out of stock" badge and
        // an acknowledge button — for meds holding 10 and 28 pills
        // (wave-4 retest batch 318). Null while the figure loads or
        // after it fails: no supply claim renders at all.
        const claim = medSupplyClaim(view, onHand, today);
        // T549: a figure that has not moved because doses were never
        // charted says so, right under the figure.
        const uncharted =
          onHand.kind === "counted" ? unchartedDosesSinceCount(view, marksRange, today) : 0;
        const unchartedNote =
          onHand.kind === "counted" && onHand.stale
            ? staleCountNote(uncharted)
            : unchartedDosesNote(uncharted);
        const recordOpen = openMed === `record-${view.medicationId}`;
        return (
          <article key={view.medicationId} className="obligation-card med-card">
            <header>
              <span className={`kind-pill ${view.kind}`}>{view.kind}</span>
              <h3>{view.medicationName}</h3>
              {/* WS3 (accessible status system): shared badge — the band is
                  the on-hand claim's status (days-based medSupplyStatus
                  calls an uncounted PRN med "expired", which is wrong). */}
              {claim && (
                <StatusBadge
                  status={medSupplyStatusFromInventory(claim.status)}
                  label={medSupplyBadgeLabel(claim.status, view.lastCountedOn)}
                />
              )}
            </header>
            <MedAllergyFlag med={view} />
            {neverCounted ? (
              <p>
                {view.strength} · No count recorded yet — a house manager,
                RN, or PM records the first count.
              </p>
            ) : (
              <>
            <p>
              {view.strength} · {onHandHeadline(onHand)}
              {daysLeftText ? ` · ${daysLeftText}` : ""}
              {!recorded && view.deliveredOn ? ` · Counted ${formatDate(view.deliveredOn)}` : ""}
              {view.kind === "prn" && view.prnDosesSinceDelivery > 0
                ? ` · ${view.prnDosesSinceDelivery} PRN dose${view.prnDosesSinceDelivery === 1 ? "" : "s"} since`
                : ""}
              {view.doseExceptions.length > 0
                ? ` · ${view.doseExceptions.length} dose exception${view.doseExceptions.length === 1 ? "" : "s"} logged`
                : ""}
            </p>
            {view.countUnknown && (
              <p className="supply-uncharted-note" role="note">
                {countUnknownNote(view.countUnknown)}
              </p>
            )}
            {recorded && (
              <p className="stack-help" style={{ marginTop: 2 }}>
                {recordedCountLabel(recorded)}
              </p>
            )}
            {unchartedNote && (
              <p className="supply-uncharted-note" role="note">
                {unchartedNote}
              </p>
            )}
            {outlook && (
              <p className="stack-help" style={{ marginTop: 2 }}>
                {outlook}
              </p>
            )}
            {onHand.kind === "unavailable" && (
              <p className="stack-help" style={{ marginTop: 2 }}>
                The dose records could not load, so no on-hand figure is shown.
                Reload the chart to try again.
              </p>
            )}
            {/* The bar draws the on-hand figure; with no figure (loading,
                unavailable) it is omitted — an empty bar reads "out". */}
            {onHand.kind === "counted" && claim && claim.status !== "unknown" && (
            <div
              role="progressbar"
              aria-label={`${view.medicationName} supply: ${STATUS_LABEL[claim.status]}`}
              aria-valuenow={Math.round(depletion)}
              aria-valuemin={0}
              aria-valuemax={100}
              style={{
                height: 8,
                borderRadius: 999,
                background: "#e9e2d8",
                overflow: "hidden",
                margin: "8px 0 4px",
              }}
            >
              <div
                style={{
                  width: `${depletion}%`,
                  height: "100%",
                  borderRadius: 999,
                  background: statusTone(claim.status),
                  transition: "width 300ms ease",
                }}
              />
            </div>
            )}
            {claim && claim.status !== "unknown" && (
            <p className="stack-help" style={{ marginTop: 2 }}>
              {STATUS_LABEL[claim.status]}
              {claim.status === "out"
                ? " — reorder immediately"
                : ` — ${reorderThresholdText(view)}`}
              {claim.alertActive && view.reorderAcknowledgedOn
                ? ` · acknowledged ${formatDate(view.reorderAcknowledgedOn)}, still low`
                : ""}
            </p>
            )}
            {claim?.alertActive && canManage && (
              <p>
                <button
                  className="button primary"
                  onClick={() => run(() => api.acknowledgeReorderAlert(view.medicationId))}
                >
                  <BellRing size={15} /> Acknowledge reorder
                </button>
              </p>
            )}
              </>
            )}
            <p style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {canManage && (
                <button
                  className="button"
                  id={`record-count-${view.medicationId}`}
                  onClick={() => setOpenMed(recordOpen ? null : `record-${view.medicationId}`)}
                  aria-expanded={recordOpen}
                >
                  <PackagePlus size={15} /> Record count or delivery
                </button>
              )}
              {canManage ? (
                <button
                  className="button"
                  onClick={() => setOpenMed(expanded ? null : view.medicationId)}
                  aria-expanded={expanded}
                >
                  <Settings2 size={15} /> Threshold & correction
                </button>
              ) : (
                <span className="stack-help">
                  Thresholds and corrections are set by the house manager,
                  RN, or PM.
                </span>
              )}
              {medLocked && roleCanLogException && (
                <span className="stack-help">
                  {medLock.message ?? `${MED_ADMIN_CLEARANCE_MESSAGE}.`}
                </span>
              )}
              {canLogException && (
                <button
                  className="button"
                  onClick={() => {
                    setExceptionMed(
                      exceptionMed === view.medicationId ? null : view.medicationId,
                    );
                    setExceptionDraft({
                      kind: "refused",
                      pills: "",
                      reason: "",
                      occurredOn: todayIso(),
                    });
                  }}
                >
                  <TriangleAlert size={15} /> Log dose exception
                </button>
              )}
              <button
                className="button"
                onClick={() =>
                  setOpenMed(openMed === `history-${view.medicationId}` ? null : `history-${view.medicationId}`)
                }
              >
                <History size={15} /> Supply history
              </button>
            </p>
            {recordOpen && canManage && (
              <div style={{ marginTop: 8 }}>
                <p className="stack-help" style={{ margin: 0 }}>
                  Count the bottle after a delivery (or any time) and enter the pills in it now.
                  The count becomes the new starting point for on hand.
                </p>
                <DeliveryForm
                  defaultRemaining={countEntryPrefill(onHand)}
                  defaultPerDay={view.dosesPerDay}
                  scheduled={view.kind === "scheduled"}
                  expectedPills={countEntryExpected(onHand)}
                  onCancel={() => {
                    setOpenMed(null);
                    document.getElementById(`record-count-${view.medicationId}`)?.focus();
                  }}
                  onMarkUnknown={
                    view.countUnknown
                      ? undefined
                      : (reason) =>
                          run(() =>
                            api.markMedCountUnknown({ medicationId: view.medicationId, reason }),
                          ).then((ok) => {
                            if (ok) setOpenMed(null);
                          })
                  }
                  onSave={(remainingPills, pillsPerDay, varianceReason) =>
                    run(() =>
                      api.recordMedDelivery({
                        medicationId: view.medicationId,
                        remainingPills,
                        pillsPerDay,
                        varianceReason: varianceReason || undefined,
                      }),
                    ).then((ok) => {
                      if (ok) setOpenMed(null);
                    })
                  }
                />
              </div>
            )}
            {exceptionMed === view.medicationId && canLogException && (
              <form
                className="renewal-upload"
                style={{ marginTop: 8 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() =>
                    api.addMedDoseException({
                      medicationId: view.medicationId,
                      kind: exceptionDraft.kind,
                      pillsAffected: Number(exceptionDraft.pills),
                      reason: exceptionDraft.reason,
                      occurredOn: exceptionDraft.occurredOn,
                    }),
                  ).then((ok) => {
                    if (ok) setExceptionMed(null);
                  });
                }}
              >
                <p className="stack-help" style={{ margin: 0 }}>
                  Only wasted pills come off the forecast — a refused or held dose
                  stays in the bottle. This is recorded permanently — corrections are
                  logged as new rows, never edits.
                </p>
                <label>
                  What happened
                  <select
                    value={exceptionDraft.kind}
                    onChange={(e) =>
                      setExceptionDraft((prev) => ({
                        ...prev,
                        kind: e.target.value as DoseExceptionKind,
                      }))
                    }
                  >
                    {EXCEPTION_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {doseExceptionKindLabel(kind)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Pills affected
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={exceptionDraft.pills}
                    onChange={(e) =>
                      setExceptionDraft((prev) => ({ ...prev, pills: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Date
                  <input
                    type="date"
                    required
                    max={todayIso()}
                    value={exceptionDraft.occurredOn}
                    onChange={(e) =>
                      setExceptionDraft((prev) => ({ ...prev, occurredOn: e.target.value }))
                    }
                  />
                </label>
                <label>
                  Reason (goes in the audit trail)
                  <input
                    type="text"
                    required
                    placeholder="e.g. individual refused the evening dose"
                    value={exceptionDraft.reason}
                    onChange={(e) =>
                      setExceptionDraft((prev) => ({ ...prev, reason: e.target.value }))
                    }
                  />
                </label>
                <button className="button primary" type="submit">
                  Log exception
                </button>
              </form>
            )}
            {expanded && canManage && (
              <div style={{ display: "grid", gap: 12, marginTop: 4 }}>
                <form
                  className="renewal-upload"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const draft = thresholdDrafts[view.medicationId] ?? String(view.lowThresholdDays);
                    run(() =>
                      api.setReorderThreshold({
                        medicationId: view.medicationId,
                        lowThresholdDays: Number(draft),
                      }),
                    );
                  }}
                >
                  <label>
                    {reorderThresholdFieldLabel(view)}
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={thresholdDrafts[view.medicationId] ?? String(view.lowThresholdDays)}
                      onChange={(e) =>
                        setThresholdDrafts((prev) => ({
                          ...prev,
                          [view.medicationId]: e.target.value,
                        }))
                      }
                    />
                  </label>
                  <button className="button primary" type="submit">
                    Save threshold
                  </button>
                </form>
                {view.countUnknown ? (
                  <p className="stack-help">{CORRECT_UNKNOWN_COUNT_MESSAGE}</p>
                ) : (
                <form
                  className="renewal-upload"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const draft = adjustDrafts[view.medicationId] ?? { delta: "", reason: "" };
                    run(() =>
                      api.adjustMedInventory({
                        medicationId: view.medicationId,
                        quantityDelta: Number(draft.delta),
                        reason: draft.reason,
                      }),
                    ).then((ok) => {
                      if (ok) {
                        setAdjustDrafts((prev) => ({
                          ...prev,
                          [view.medicationId]: { delta: "", reason: "" },
                        }));
                      }
                    });
                  }}
                >
                  <label>
                    Correct count by (± pills)
                    <input
                      type="number"
                      step="1"
                      placeholder="+5 or -3"
                      value={adjustDrafts[view.medicationId]?.delta ?? ""}
                      onChange={(e) =>
                        setAdjustDrafts((prev) => ({
                          ...prev,
                          [view.medicationId]: {
                            delta: e.target.value,
                            reason: prev[view.medicationId]?.reason ?? "",
                          },
                        }))
                      }
                    />
                  </label>
                  <label>
                    Reason (goes in the audit trail)
                    <input
                      type="text"
                      placeholder="e.g. spilled bottle, recount found 4 extra"
                      value={adjustDrafts[view.medicationId]?.reason ?? ""}
                      onChange={(e) =>
                        setAdjustDrafts((prev) => ({
                          ...prev,
                          [view.medicationId]: {
                            delta: prev[view.medicationId]?.delta ?? "",
                            reason: e.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                  <button className="button primary" type="submit">
                    <Pill size={15} /> Apply correction
                  </button>
                </form>
                )}
              </div>
            )}
            {openMed === `history-${view.medicationId}` && (
              <ul className="person-renewals" style={{ marginTop: 8 }}>
                {view.deliveries.length === 0 && view.doseExceptions.length === 0 && (
                  <li>No delivery counts recorded yet.</li>
                )}
                {[...view.doseExceptions]
                  .sort((a, b) => (a.occurredOn < b.occurredOn ? 1 : -1))
                  .map((exception) => (
                    <li key={exception.id}>
                      <span>
                        <strong>{formatDate(exception.occurredOn)}</strong> —{" "}
                        {doseExceptionKindLabel(exception.kind)}: {exception.pillsAffected} pill
                        {exception.pillsAffected === 1 ? "" : "s"} · {exception.reason}
                      </span>
                    </li>
                  ))}
                {view.deliveries.map((delivery) => (
                  <li key={delivery.id}>
                    <span>
                      {deliveryHistoryLabel(delivery, {
                        medicationName: view.medicationName,
                        individualName:
                          workspace?.individuals.find(
                            (person) => person.id === individualId,
                          )?.name ?? "Individual",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </section>
  );
}
