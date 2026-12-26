import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createApi, isSupabaseConfigured, type ComplyraApi, type WorkspaceView } from "./index";
import { plainReads } from "./plainReads";
import { plainWorkspace } from "./plainWorkspace";
import { LoadStallWatchdog, workspaceLoadPending } from "./loadWatchdog";
import { clearRememberedUnread } from "./bellMemory";
import { clearAllMessageDrafts } from "./messageDrafts";
import { clearAllPrintChoices } from "./printChoices";
import type { LoginInput, SessionUser } from "./types";
import { LOGIN_NO_MEMBERSHIP_MESSAGE } from "./types";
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
  signIn: (input: LoginInput) => Promise<void>;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Delete the signed-in person's account, then show the sign-in screen. */
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<void>;
}

/** Exported so component tests can stub the data layer (jsdom harnesses). */
export const DataContext = createContext<DataContextValue | null>(null);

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

function asErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => plainReads(createApi()), []);
  const usingHostedBackend = isSupabaseConfigured();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [viewer, setViewer] = useState<ViewerHome | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadStalled, setLoadStalled] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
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

  function clearSession() {
    requestId.current++;
    // T596 follow-up: message drafts outlive a reload, never a session.
    clearAllMessageDrafts();
    clearAllPrintChoices();
    clearRememberedUnread();
    setSession(null);
    setViewer(null);
    setWorkspace(null);
    setError("");
    setLoading(false);
  }

  // A deliberate sign-out (or deleting your own account) also ends the
  // session; only a session that ended on its own leaves the "your session
  // ended" note for the sign-in screen.
  const signingOut = useRef(false);
  async function endOnPurpose(end: () => Promise<void>) {
    signingOut.current = true;
    clearSessionEnded();
    try {
      await end();
    } finally {
      setTimeout(() => {
        signingOut.current = false;
      }, 1000);
    }
  }
  useEffect(
    () =>
      api.watchSessionLoss?.(() => {
        if (!signingOut.current) markSessionEnded();
        clearSession();
      }),
    [api],
  );

  async function refresh(nextSession?: SessionUser | null) {
    const request = ++requestId.current;
    try {
      const active = nextSession === undefined ? await api.getSession() : nextSession;
      if (request !== requestId.current) return;
      setSession((previous) => stableSession(previous, active));
      if (!active || active.mustChangePassword || (!active.platformAdmin && active.agencyStatus !== "active")) {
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
        signIn: async (input) => {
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
          setSession(next);
          await refresh(next);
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
          await refresh(ready).catch(() => {});
        },
        signOut: () =>
          endOnPurpose(async () => {
            clearSession();
            await api.signOut();
          }),
        deleteAccount: () =>
          endOnPurpose(async () => {
            await api.deleteMyAccount();
            clearSession();
          }),
        refresh: () => refresh(),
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
