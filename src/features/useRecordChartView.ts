/**
 * Asks the server to record that this chart is open. The chart page uses it, and
 * so do the phone's own chart sections (Health, Care plans, Consents, Life
 * events). It runs when the chart is on screen, when another person's chart
 * replaces it, and when the reader comes back to a chart left open. The server
 * writes at most one entry per viewer and person every 15 minutes, so asking
 * again is harmless.
 *
 * Recording never holds up care: the chart does not wait for it. A failed save
 * is tried twice more.
 */
import { useEffect } from "react";
import type { ComplyraApi } from "../data/localApi";

const RETRY_MS: readonly number[] = [3_000, 15_000];

export function useRecordChartView(
  api: Pick<ComplyraApi, "recordChartView">,
  individualId: string,
  open: boolean,
  retryMs: readonly number[] = RETRY_MS,
) {
  useEffect(() => {
    if (!api.recordChartView || !open || !individualId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const send = (attempt = 0) => {
      clearTimeout(timer);
      api.recordChartView!(individualId).catch((error: unknown) => {
        if (attempt >= retryMs.length) {
          console.error("This chart view could not be recorded.", error);
          return;
        }
        // Still sent if the chart closes first: the chart was opened.
        const retry = setTimeout(() => send(attempt + 1), retryMs[attempt]);
        if (!closed) timer = retry;
      });
    };
    const onReturn = () => {
      if (document.visibilityState !== "hidden") send();
    };
    send();
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onReturn);
    };
    // retryMs is a constant list; a new array must not record again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, individualId, open]);
}
