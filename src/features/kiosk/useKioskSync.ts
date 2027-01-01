/**
 * useKioskSync.ts — flush the offline kiosk punch queue, reconciled with the
 * server-confirmed record (A2).
 *
 * Runs a sync pass on mount, on the browser `online` event, and on a
 * 30-second interval; the page also runs one right after a punch is queued
 * and on every sign-in. Each pass walks the queue oldest first:
 *
 *   - When the client can read the server state (fetchKioskPunchState, gated
 *     by the record's token + clock pass), a record the server ALREADY holds
 *     (same kind, same original instant) is removed without being re-sent —
 *     the punch reached the server even though the kiosk queued it, so
 *     re-sending would write a duplicate or be refused forever.
 *   - Otherwise the record is submitted and removed only on success.
 *   - A failure keeps the record and HOLDS that person's later records for
 *     the next pass, so one person's punches are never reordered (an "out"
 *     never lands before its "in"). Nothing is ever dropped.
 *
 * Exposes the pending records so the kiosk can show "N punches waiting to
 * sync", clear a punch's "saved on this kiosk" note the moment it is
 * confirmed, and lay unconfirmed punches over the server state.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { KioskClient, KioskServerPunchState } from "./kioskClient";
import {
  bumpQueuedAttempts,
  listQueued,
  removeQueued,
  type QueuedPunch,
} from "./kioskQueue";
import { isConfirmedOnServer } from "./kioskReconcile";

const SYNC_INTERVAL_MS = 30_000;

export function useKioskSync(client: KioskClient | null) {
  const [pending, setPending] = useState<QueuedPunch[]>([]);
  const [syncing, setSyncing] = useState(false);
  const runningRef = useRef<Promise<void> | null>(null);

  const refreshCount = useCallback(async () => {
    try {
      setPending(await listQueued());
    } catch {
      // IndexedDB unavailable (private mode, etc.) — the queue simply
      // doesn't persist; direct submits still work when online.
      setPending([]);
    }
  }, []);

  const runPass = useCallback(
    async (activeClient: KioskClient) => {
      setSyncing(true);
      try {
        const queued = await listQueued();
        const held = new Set<string>();
        // One server read per sign-in (token + pass) per pass.
        const states = new Map<string, Promise<KioskServerPunchState | null>>();
        const keyOf = (record: QueuedPunch) => `${record.token}\u0000${record.input.pass}`;
        const serverState = (record: QueuedPunch) => {
          if (!activeClient.fetchKioskPunchState) return Promise.resolve(null);
          const key = keyOf(record);
          let state = states.get(key);
          if (!state) {
            state = activeClient
              .fetchKioskPunchState(record.token, record.input.pass)
              .catch(() => null);
            states.set(key, state);
          }
          return state;
        };
        for (const record of queued) {
          const who = record.input.staffId;
          if (held.has(who)) continue;
          try {
            const state = await serverState(record);
            if (state && isConfirmedOnServer(record, state)) {
              await removeQueued(record.id);
              continue;
            }
            await activeClient.submitKioskPunch(record.token, record.input);
            await removeQueued(record.id);
            // The server changed: the next record re-reads it.
            states.delete(keyOf(record));
          } catch {
            held.add(who);
            await bumpQueuedAttempts(record.id).catch(() => undefined);
          }
        }
      } catch {
        // Queue unreadable — nothing to flush.
      } finally {
        setSyncing(false);
        await refreshCount();
      }
    },
    [refreshCount],
  );

  /**
   * Run a sync pass; resolves when the queue state is fresh. A call made
   * while a pass is running waits for it and then runs one more pass (the
   * running pass may have read the queue before the caller's punch landed).
   */
  const syncNow = useCallback(async (): Promise<void> => {
    if (!client) return;
    const running = runningRef.current;
    if (running) {
      await running;
      if (runningRef.current) return runningRef.current;
    }
    const pass = runPass(client).finally(() => {
      runningRef.current = null;
    });
    runningRef.current = pass;
    return pass;
  }, [client, runPass]);

  useEffect(() => {
    if (!client) return;
    void refreshCount();
    void syncNow();
    const onOnline = () => void syncNow();
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => void syncNow(), SYNC_INTERVAL_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [client, refreshCount, syncNow]);

  return { pendingCount: pending.length, pending, syncing, syncNow, refreshCount };
}
