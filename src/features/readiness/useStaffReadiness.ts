/**
 * useStaffReadiness — the ONE way a surface reads readiness verdicts
 * (HR P0, H-17/H-18, 2026-12-05).
 *
 * Staff list, Team Compliance, My Compliance, the Overview cards and the
 * scheduling flag all call this hook, which runs the readiness engine
 * (data/staffReadiness.ts) over the same HrStore + API calls for every
 * caller. Results are shared through a small cache keyed on the agency,
 * the viewer and the readiness revision: when HR verifies a requirement,
 * the store signals readinessSignal, the revision moves, the cache is
 * dropped and every mounted surface re-derives — in the same session,
 * with no reload.
 */
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { todayIso } from "../../data/chart";
import { DataContext } from "../../data/DataProvider";
import { createHrStore } from "../../data/hrStore";
import {
  readinessRevision,
  subscribeReadiness,
} from "../../data/readinessSignal";
import {
  loadStaffReadiness,
  readinessSharedReads,
  type ReadinessApi,
  type ReadinessSharedReads,
  type ReadinessStore,
  type ReadinessSubject,
  type StaffReadiness,
} from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { settleWithin } from "../../data/settleWithin";

/**
 * T580: a verdict that has not arrived by now is reported as failed
 * (with a plain message) instead of leaving "Loading…" on screen forever.
 */
export const READINESS_LIMIT_MS = 30_000;

/**
 * Optional injection point for the readiness store/API (tests, previews).
 * Production renders no provider: the hooks build the session's HrStore
 * and read the API from the DataProvider.
 */
export const ReadinessDepsContext = createContext<{
  store?: ReadinessStore;
  api?: ReadinessApi | null;
} | null>(null);

/** Re-renders whenever readiness evidence changes in this session. */
export function useReadinessRevision(): number {
  return useSyncExternalStore(subscribeReadiness, readinessRevision, readinessRevision);
}

/* ------------------------------ shared cache ----------------------------- */

/** Cross-surface reuse window; a readiness write invalidates immediately. */
const CACHE_TTL_MS = 30_000;

interface ReadinessContext {
  key: string;
  createdAt: number;
  shared: ReadinessSharedReads;
  results: Map<string, Promise<StaffReadiness>>;
}

let context: ReadinessContext | null = null;

function contextFor(
  store: ReadinessStore,
  agencyId: string,
  viewerId: string,
  revision: number,
): ReadinessContext {
  const key = `${agencyId}|${viewerId}|${revision}`;
  const now = Date.now();
  if (!context || context.key !== key || now - context.createdAt > CACHE_TTL_MS) {
    context = {
      key,
      createdAt: now,
      shared: readinessSharedReads(store),
      results: new Map(),
    };
  }
  return context;
}

/** Test seam: forget every cached verdict. */
export function resetReadinessCache(): void {
  context = null;
}

/**
 * Load verdicts for a set of staff, sharing one cached context. Exposed
 * for non-hook callers; surfaces use the hooks below.
 */
export async function readStaffReadiness(
  store: ReadinessStore,
  api: ReadinessApi | null | undefined,
  viewer: Pick<SessionUser, "agencyId" | "userId">,
  subjects: ReadinessSubject[],
  revision = readinessRevision(),
): Promise<Map<string, StaffReadiness>> {
  const ctx = contextFor(store, viewer.agencyId, viewer.userId, revision);
  const nowIso = new Date().toISOString();
  const today = todayIso();
  const entries = await Promise.all(
    subjects.map(async (subject) => {
      const cacheKey = `${subject.userId}|${subject.roleKey}`;
      let pending = ctx.results.get(cacheKey);
      if (!pending) {
        pending = loadStaffReadiness(store, api, subject, ctx.shared, { nowIso, today });
        ctx.results.set(cacheKey, pending);
        // A failed load must not poison the cache for the next caller.
        pending.catch(() => {
          if (ctx.results.get(cacheKey) === pending) ctx.results.delete(cacheKey);
        });
      }
      return [subject.userId, await pending] as const;
    }),
  );
  return new Map(entries);
}

/* --------------------------------- hooks --------------------------------- */

export interface StaffReadinessState {
  loading: boolean;
  error: string;
  /** Verdict per staff member id (absent while loading or on error). */
  byStaff: Map<string, StaffReadiness>;
}

/**
 * Verdicts for a list of staff. `session` null disables loading (role
 * gates). Optional `deps` injects the store/API (tests, callers that
 * already hold a store).
 */
export function useStaffReadiness(
  session: SessionUser | null,
  subjects: ReadinessSubject[],
  deps?: { store?: ReadinessStore; api?: ReadinessApi | null },
): StaffReadinessState {
  // Read the context directly (not useData) so a surface rendered outside
  // the provider — a test harness, an isolated preview — still works.
  const data = useContext(DataContext);
  const provided = useContext(ReadinessDepsContext);
  const api =
    deps?.api !== undefined
      ? deps.api
      : provided?.api !== undefined
        ? provided.api
        : ((data?.api ?? null) as ReadinessApi | null);
  const injectedStore = deps?.store ?? provided?.store;
  const store = useMemo<ReadinessStore | null>(
    () =>
      injectedStore ??
      (session
        ? createHrStore({
            agencyId: session.agencyId,
            userId: session.userId,
            roleKey: session.roleKey,
          })
        : null),
    [injectedStore, session],
  );
  const revision = useReadinessRevision();
  // Stable dependency key: callers pass fresh array literals.
  const subjectsKey = subjects.map((s) => `${s.userId}:${s.roleKey}`).join(",");
  const [state, setState] = useState<StaffReadinessState>({
    loading: Boolean(session && subjects.length),
    error: "",
    byStaff: new Map(),
  });

  useEffect(() => {
    if (!session || !store || subjects.length === 0) {
      setState({ loading: false, error: "", byStaff: new Map() });
      return;
    }
    let cancelled = false;
    // Keep the previous verdicts on screen while re-deriving, so a
    // verification flips the badge in place instead of flashing "Loading".
    // T819: someone with no verdict yet is still being checked, so a newly
    // picked person never reads as "not checked" while their read runs.
    setState((prev) => ({
      ...prev,
      loading: subjects.some((subject) => !prev.byStaff.has(subject.userId)),
      error: "",
    }));
    settleWithin(
      readStaffReadiness(store, api, session, subjects, revision),
      READINESS_LIMIT_MS,
      "Compliance took too long to load. Check your connection, then open this page again.",
    )
      .then((byStaff) => {
        if (!cancelled) setState({ loading: false, error: "", byStaff });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          loading: false,
          error:
            err instanceof Error && err.message
              ? err.message
              : "Could not load readiness.",
          byStaff: new Map(),
        });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, api, session, subjectsKey, revision]);

  return state;
}

/** The signed-in user's own verdict (My Compliance, Overview, mobile). */
export function useOwnReadiness(
  session: SessionUser | null,
  deps?: { store?: ReadinessStore; api?: ReadinessApi | null },
): { loading: boolean; error: string; readiness: StaffReadiness | null } {
  const subjects = session ? [{ userId: session.userId, roleKey: session.roleKey }] : [];
  const state = useStaffReadiness(session, subjects, deps);
  return {
    loading: state.loading,
    error: state.error,
    readiness: session ? state.byStaff.get(session.userId) ?? null : null,
  };
}
