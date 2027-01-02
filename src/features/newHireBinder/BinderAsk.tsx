/**
 * T779: the in-app request under an identity row. HR asks, sees where it
 * stands and can cancel; the person asked sees what is wanted and by when.
 */
import { useCallback, useEffect, useState } from "react";
import { BellRing, Clock, TimerOff } from "lucide-react";
import { confirmDialog } from "../../components/ConfirmDialog";
import type { HrStore } from "../../data/hrStore";
import {
  BINDER_REQUEST_DAYS, BINDER_REQUEST_LABELS, binderRequestDay, binderRequestState, latestBinderRequest,
  type BinderRequest,
} from "../../data/binderRequests";
import type { DerivedBinderItem } from "../../data/newHireBinder";
import "../candidates/candidateIntake.css";

export function useBinderAsks(store: HrStore, staffId: string, reloadKey: unknown) {
  const [rows, setRows] = useState<BinderRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    store.listBinderRequests(staffId).then(
      (next) => { if (live) setRows(next); },
      // The binder still works; the row says the requests could not be read.
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [store, staffId, reloadKey, turn]);
  useEffect(() => setError(""), [staffId]);

  const run = useCallback(async (step: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await step();
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "Could not save the request.");
    } finally {
      setBusy(false);
      setTurn((n) => n + 1);
    }
  }, []);

  return {
    rows, failed, busy, error,
    ask: (itemKey: string) => run(() => store.requestBinderDocument(staffId, itemKey)),
    cancel: (requestId: string) => run(() => store.cancelBinderRequest(requestId)),
  };
}

export type BinderAsks = ReturnType<typeof useBinderAsks>;

/**
 * T828: the request reaches the person the moment it is made, so HR sees who
 * gets it, for how long, and the notice itself before anything is sent. The
 * notice is written by request_binder_document; these are the same words.
 */
function confirmAsk(staffName: string, label: string): Promise<boolean> {
  const until = new Date(Date.now() + BINDER_REQUEST_DAYS * 86_400_000);
  const noticeDay = until.toLocaleDateString("en-US", {
    timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric",
  });
  return confirmDialog({
    title: `Ask ${staffName} for their ${label}?`,
    body: "Nothing is sent until you choose Send request.",
    points: [
      `${staffName} gets this notice in the app: “HR needs your ${label}. Upload a copy in your New Hire Binder by ${noticeDay}.”`,
      `Open until ${binderRequestDay(until.toISOString())}. You can cancel the request before then.`,
    ],
    confirmLabel: "Send request",
  });
}

export function BinderAsk({ row, asks, mode, staffName }: {
  row: DerivedBinderItem;
  asks: BinderAsks;
  /** "hr" asks and cancels; "self" is the person asked. */
  mode: "hr" | "self";
  staffName: string;
}) {
  const label = BINDER_REQUEST_LABELS[row.item.key];
  if (!label) return null;
  if (asks.failed) {
    return mode === "hr"
      ? <p className="hub-item-sub" role="status">Requests could not be read. Reload to try again.</p>
      : null;
  }
  if (!asks.rows) return null;
  const latest = latestBinderRequest(asks.rows, row.item.key);
  const state = latest ? binderRequestState(latest) : null;

  if (mode === "self") {
    return latest && state === "open" ? (
      <p className="candidate-chip candidate-request-state binder-ask-state waiting">
        <BellRing size={16} aria-hidden="true" /> HR asked for this. Upload a copy by {binderRequestDay(latest.expiresAt)}.
      </p>
    ) : null;
  }

  if (latest && state === "open") {
    return (
      <div className="binder-request">
        <p className="candidate-chip candidate-request-state binder-ask-state waiting">
          <Clock size={16} aria-hidden="true" /> Asked in the app, waiting for {staffName}
        </p>
        <p className="hub-item-sub">
          {latest.requestedByName} asked on {binderRequestDay(latest.requestedAt)}. Open until {binderRequestDay(latest.expiresAt)}.
        </p>
        <button type="button" className="hub-btn" disabled={asks.busy} onClick={() => void asks.cancel(latest.id)}>
          Cancel request<span className="candidate-visually-hidden"> for the {label}</span>
        </button>
      </div>
    );
  }
  // A copy already here (or a current record) needs no request; one sent back does.
  if (row.satisfied || (row.document && row.document.status !== "returned")) return null;
  return (
    <div className="binder-request">
      {latest && state === "expired" && (
        <p className="candidate-chip candidate-request-state binder-ask-state expired">
          <TimerOff size={16} aria-hidden="true" /> Request ended {binderRequestDay(latest.expiresAt)} with no upload
        </p>
      )}
      <p className="hub-item-sub">{staffName} gets a notice that opens their own binder, where they upload it.</p>
      <button type="button" className="hub-btn" disabled={asks.busy} onClick={async () => {
        if (await confirmAsk(staffName, label)) await asks.ask(row.item.key);
      }}>
        <BellRing size={15} aria-hidden="true" /> {state === "expired" ? "Ask again in the app" : "Ask in the app"}
        <span className="candidate-visually-hidden"> for the {label}</span>
      </button>
    </div>
  );
}
