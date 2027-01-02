import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createApi, isSupabaseConfigured, type ComplyraApi, type WorkspaceView } from "./index";
import { plainReads } from "./plainReads";
import { plainWorkspace } from "./plainWorkspace";
import { shareSavesAs, tellingSaves, tellOtherTabs, useOnSavedElsewhere } from "./savedElsewhere";
import { notifyReadinessChanged } from "./readinessSignal";
import { settleWithin } from "./settleWithin";
import { LoadStallWatchdog, workspaceLoadPending } from "./loadWatchdog";
import { clearRememberedUnread } from "./bellMemory";
import { clearAllMessageDrafts } from "./messageDrafts";
import { clearAllPrintChoices } from "./printChoices";
import { isNativeApp } from "../mobile/native";
import { readLastActivity } from "../mobile/nativeShell";
import { inactivityPhase } from "../security/inactivity";
import type { LoginInput, SessionUser } from "./types";
import { LOGIN_NO_MEMBERSHIP_MESSAGE } from "./types";
import type { AllergiesOnFile } from "./planStack";
import type { ViewerHome } from "./familyAccess";
import { clearSessionEnded, markSessionEnded } from "../auth/sessionEndedNotice";

export interface DataContextValue {
  api: ComplyraApi;
  session: SessionUser | null;
  /**
   * PHASE 8: the signed-in family viewer's read-only view. Set only for a
   * family-access account (never a staff session); the server decides.
   */
  viewer?: ViewerHome | null;
  workspace: WorkspaceView | null;
  loading: boolean;
  loadStalled: boolean;
  error: string;
  usingHostedBackend: boolean;
  /** True when the session was saved from an earlier visit, not signed in just now. */
  restored?: boolean;
  signIn: (input: LoginInput) => Promise<void>;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Delete the signed-in person's account, then show the sign-in screen. */
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<void>;
  /**
   * Put an allergy list that was just saved on every screen now, then reload
   * the workspace behind it. The reload is dozens of queries: until it landed,
   * the chart kept showing the old list, and a failed one kept it for good.
   */
  showSavedAllergies?: (individualId: string, onFile: AllergiesOnFile) => void;
}

/** Exported so component tests can stub the data layer (jsdom harnesses). */
export const DataContext = createContext<DataContextValue | null>(null);

/**
 * How long a refresh waits for the one already running. A read that is slow
 * or never answers must not hold up the newest saved change for longer.
 */
export const REFRESH_WAIT_MS = 3_000;

/**
 * T527: a reload that returns the same signed-in session keeps the SAME
 * object. Dozens of hooks re-read (and show "loading") when the session
 * object changes; a fresh-but-identical copy on every refresh made each
 * reload blank the consent register, readiness and other sections, which
 * collapsed the page and threw the reader back to the top of the chart.
 */
export function stableSession(
  previous: SessionUser | null,
  next: SessionUser | null,
): SessionUser | null {
  if (!previous || !next) return next;
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

/** The workspace with one Individual's allergy list replaced, everywhere it is carried. */
function withAllergies(view: WorkspaceView, individualId: string, onFile: AllergiesOnFile): WorkspaceView {
  // A first allergy can be the first thing saved on a profile: the list row
  // then has none yet, and the plan stack carries the blank one.
  const stacked = view.planStacks.find((row) => row.individualId === individualId)?.profile;
  return {
    ...view,
    individuals: view.individuals.map((row) => {
      const profile = row.id === individualId ? (row.profile ?? stacked) : null;
      return profile ? { ...row, profile: { ...profile, ...onFile } } : row;
    }),
    planStacks: view.planStacks.map((row) =>
      row.individualId === individualId ? { ...row, profile: { ...row.profile, ...onFile } } : row,
    ),
  };
}

function asErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => tellingSaves(plainReads(createApi())), []);
  const usingHostedBackend = isSupabaseConfigured();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [viewer, setViewer] = useState<ViewerHome | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadStalled, setLoadStalled] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const [restored, setRestored] = useState(true);
  // Once a session has ended, a save that finishes late must not reload it
  // while the server is still completing the sign-out.
  const ended = useRef(false);
  const pendingSignOut = useRef<Promise<void> | null>(null);
  // T525: the workspace currently on screen, so a failed reload after a save
  // keeps it instead of blanking the app (the caller shows the error).
  const workspaceRef = useRef<WorkspaceView | null>(null);
  workspaceRef.current = workspace;
  const watchdog = useRef<LoadStallWatchdog | null>(null);
  if (!watchdog.current) {
    watchdog.current = new LoadStallWatchdog(setLoadStalled);
  }

  // Stall watchdog: while a load stays unsettled (session restoring, or a
  // session present with no workspace and no error) the timer runs; past
  // the threshold App.tsx swaps the bare spinner for a recovery card. Any
  // settle — session resolved, workspace landed, or an error — clears it.
  useEffect(() => {
    watchdog.current?.update(workspaceLoadPending({ loading, session, workspace, error }));
  }, [loading, session, workspace, error]);
  useEffect(() => () => watchdog.current?.dispose(), []);

  const clearSession = useCallback(() => {
    ended.current = true;
    requestId.current++;
    shareSavesAs(null);
    // T596 follow-up: message drafts outlive a reload, never a session.
    clearAllMessageDrafts();
    clearAllPrintChoices();
    clearRememberedUnread();
    setSession(null);
    setViewer(null);
    setWorkspace(null);
    setError("");
    setLoading(false);
  }, []);

  // A deliberate sign-out (or deleting your own account) also ends the
  // session; only a session that ended on its own leaves the "your session
  // ended" note for the sign-in screen.
  const signingOut = useRef(false);
  const endOnPurpose = useCallback(async (end: () => Promise<void>) => {
    signingOut.current = true;
    clearSessionEnded();
    try {
      await end();
    } finally {
      setTimeout(() => {
        signingOut.current = false;
      }, 1000);
    }
  }, []);
  // Records leave the screen before the server call, and two sign-outs at once
  // (the idle clock and the button) share one call.
  const signOut = useCallback(() => {
    if (pendingSignOut.current) return pendingSignOut.current;
    clearSession();
    const pending = endOnPurpose(() => api.signOut())
      .catch((err) => setError(asErrorMessage(err, "Could not complete sign-out.")))
      .finally(() => { pendingSignOut.current = null; });
    pendingSignOut.current = pending;
    return pending;
  }, [api, clearSession, endOnPurpose]);
  useEffect(
    () =>
      api.watchSessionLoss?.(() => {
        if (!signingOut.current) markSessionEnded();
        clearSession();
      }, () => readChanged.current()),
    [api, clearSession],
  );

  /**
   * One workspace read is dozens of queries, and several saves can each ask
   * for one at once. A refresh asked for while a read is running waits for it
   * and shares one follow-up read with everyone else who asks meanwhile. It
   * never joins the running read, which may have started before the save.
   * Screens ask after a save, so the other tabs are told to read it too.
   */
  const runningRead = useRef<Promise<void> | null>(null);
  const waitingRead = useRef<{ request: number; done: Promise<void> } | null>(null);
  function refresh(): Promise<void> {
    if (!ended.current) tellOtherTabs("workspace");
    return reload();
  }

  // Another tab saved: read again, without telling it back. A failed read
  // keeps what is on screen.
  useOnSavedElsewhere((kind) => {
    if (kind === "workspace") {
      api.forgetReferenceData?.();
      void reload().catch(() => {});
    }
    // A certificate moves the readiness verdicts, as it did in the tab that saved it.
    if (kind === "certificates") notifyReadinessChanged();
  });
  // A background check found a role, rule or setting changed on another device.
  const readChanged = useRef(() => {});
  readChanged.current = () => { void reload().catch(() => {}); };
  useEffect(() => api.watchReferenceData?.(() => readChanged.current()), [api]);
  const sharesAs = session ? `${session.agencyId}:${session.userId}` : null;
  useEffect(() => {
    shareSavesAs(sharesAs, !usingHostedBackend);
    return () => shareSavesAs(null);
  }, [sharesAs, usingHostedBackend]);

  function reload(): Promise<void> {
    if (ended.current) return Promise.resolve();
    // A sign-in or sign-out since then has dropped the waiting read.
    if (waitingRead.current?.request === requestId.current) return waitingRead.current.done;
    const request = ++requestId.current;
    if (!runningRead.current) return startRead(request);
    const done = settleWithin(runningRead.current, REFRESH_WAIT_MS)
      .catch(() => {})
      .then(() => {
        if (waitingRead.current?.request === request) waitingRead.current = null;
        if (request === requestId.current) return startRead(request);
      });
    waitingRead.current = { request, done };
    return done;
  }

  function showSavedAllergies(individualId: string, onFile: AllergiesOnFile) {
    if (ended.current) return;
    setWorkspace((view) => view && withAllergies(view, individualId, onFile));
    // Asking now also drops the answer of any read that started before the save.
    void refresh().catch(() => {});
  }

  function startRead(request: number, nextSession?: SessionUser): Promise<void> {
    const read = readWorkspace(request, nextSession);
    const settled = () => {
      if (runningRead.current === tracked) runningRead.current = null;
    };
    const tracked: Promise<void> = read.then(settled, settled);
    runningRead.current = tracked;
    return read;
  }

  async function readWorkspace(request: number, nextSession?: SessionUser) {
    try {
      const active = nextSession === undefined ? await api.getSession() : nextSession;
      if (request !== requestId.current) return;
      if (!active) {
        clearSession();
        return;
      }
      if (session?.userId !== active.userId || session?.agencyId !== active.agencyId) setWorkspace(null);
      setSession((previous) => stableSession(previous, active));
      if (active.mustChangePassword || (!active.platformAdmin && active.agencyStatus !== "active")) {
        setWorkspace(null);
        return;
      }
      const view = await api.loadWorkspace(active);
      if (request !== requestId.current) return;
      setWorkspace(plainWorkspace(view));
      setError("");
    } catch (err) {
      if (request !== requestId.current) return;
      // A reload that fails (a dropped connection while re-checking the
      // session, a slow query) never ends the session or hides the loaded
      // workspace: the caller reports it and the next reload retries.
      if (!workspaceRef.current) {
        setWorkspace(null);
        setError(asErrorMessage(err, "Could not load the workspace."));
      }
      throw err;
    }
  }

  useEffect(() => {
    let cancelled = false;
    const request = ++requestId.current;
    (async () => {
      try {
        const existing = await api.getSession();
        if (cancelled || request !== requestId.current) return;
        setSession(existing);
        // The staff idle clock does not cover a family-access sign-in, so a stale
        // one saved in the phone app ends here instead of reopening the record.
        if (!existing && isNativeApp() && inactivityPhase(readLastActivity(), Date.now()) === "expired") {
          await api.signOut();
          return;
        }
        if (!existing && typeof api.getViewerHome === "function") {
          const home = await api.getViewerHome();
          if (cancelled || request !== requestId.current) return;
          setViewer(home);
        }
        if (
          existing &&
          !existing.mustChangePassword &&
          (existing.platformAdmin || existing.agencyStatus === "active")
        ) {
          const view = await api.loadWorkspace(existing);
          if (!cancelled && request === requestId.current) setWorkspace(plainWorkspace(view));
        }
      } catch (err) {
        if (!cancelled && request === requestId.current) {
          setError(asErrorMessage(err, "Could not load the workspace."));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      requestId.current++;
    };
  }, [api]);

  return (
    <DataContext.Provider
      value={{
        api,
        session,
        viewer,
        workspace,
        loading,
        loadStalled,
        error,
        usingHostedBackend,
        restored,
        signIn: async (input) => {
          await pendingSignOut.current;
          const request = ++requestId.current;
          setError("");
          setWorkspace(null);
          setViewer(null);
          let next: SessionUser;
          try {
            next = await api.signIn(input);
          } catch (err) {
            // A family-access account has no staff membership by design.
            if (err instanceof Error && err.message === LOGIN_NO_MEMBERSHIP_MESSAGE) {
              const home = await api.getViewerHome().catch(() => null);
              if (request !== requestId.current) return;
              if (home) {
                setSession(null);
                setViewer(home);
                return;
              }
            }
            throw err;
          }
          if (request !== requestId.current) return;
          ended.current = false;
          setRestored(false);
          setSession(next);
          await startRead(++requestId.current, next);
        },
        changePassword: async (currentPassword, nextPassword) => {
          const request = requestId.current;
          setError("");
          await api.changePassword(currentPassword, nextPassword);
          if (request !== requestId.current) return;
          const ready = await api.getSession();
          if (request !== requestId.current) return;
          if (!ready) {
            clearSession();
            return;
          }
          await startRead(++requestId.current, ready).catch(() => {});
        },
        signOut,
        deleteAccount: () =>
          endOnPurpose(async () => {
            await api.deleteMyAccount();
            clearSession();
          }),
        refresh,
        showSavedAllergies,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const value = useContext(DataContext);
  if (!value) throw new Error("useData must be used within DataProvider");
  return value;
}
