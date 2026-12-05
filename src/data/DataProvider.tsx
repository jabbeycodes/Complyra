import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createApi, isSupabaseConfigured, type ComplyraApi, type WorkspaceView } from "./index";
import { LoadStallWatchdog, workspaceLoadPending } from "./loadWatchdog";
import { isStandaloneHash } from "../navigation/routes";
import IdleSession from "../security/IdleSession";
import type { LoginInput, SessionUser } from "./types";

export interface DataContextValue {
  api: ComplyraApi;
  session: SessionUser | null;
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

function asErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => createApi(), []);
  const usingHostedBackend = isSupabaseConfigured();
  const [session, setSession] = useState<SessionUser | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadStalled, setLoadStalled] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const ended = useRef(false);
  const signingOut = useRef<Promise<void> | null>(null);
  const [restored, setRestored] = useState(true);
  const previousUser = useRef<string | undefined>(undefined);

  // A route opened while signed out still works. Drop a departing user's
  // private route so the next user on this device starts from their landing page.
  useLayoutEffect(() => {
    const { hash, pathname, search } = window.location;
    if (previousUser.current && !session && hash && !isStandaloneHash(hash)) {
      window.history.replaceState(null, "", pathname + search);
    }
    previousUser.current = session?.userId;
  }, [session?.userId]);

  const clearSession = useCallback(() => {
    ended.current = true;
    requestId.current++;
    setSession(null);
    setWorkspace(null);
    setError("");
    setLoading(false);
  }, []);

  const signOut = useCallback((scope: "local" | "global" = "global") => {
    if (signingOut.current) return signingOut.current;
    clearSession();
    const pending = api.signOut(scope)
      .catch((err) => setError(asErrorMessage(err, "Could not complete sign-out.")))
      .finally(() => { signingOut.current = null; });
    signingOut.current = pending;
    return pending;
  }, [api, clearSession]);

  const expireSession = useCallback(() => { void signOut("local"); }, [signOut]);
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

  async function refresh(nextSession?: SessionUser | null) {
    if (ended.current) return;
    const request = ++requestId.current;
    try {
      const active = nextSession === undefined ? await api.getSession() : nextSession;
      if (request !== requestId.current) return;
      if (!active) {
        clearSession();
        return;
      }
      if (session?.userId !== active.userId || session?.agencyId !== active.agencyId) setWorkspace(null);
      setSession(active);
      if (active.mustChangePassword || (!active.platformAdmin && active.agencyStatus !== "active")) {
        setWorkspace(null);
        return;
      }
      const view = await api.loadWorkspace(active);
      if (request !== requestId.current) return;
      setWorkspace(view);
      setError("");
    } catch (err) {
      if (request !== requestId.current) return;
      setWorkspace(null);
      setError(asErrorMessage(err, "Could not load the workspace."));
      throw err;
    }
  }

  useEffect(() => {
    const unsubscribe = api.onAuthLoss?.(clearSession);
    let cancelled = false;
    const request = ++requestId.current;
    (async () => {
      try {
        const existing = await api.getSession();
        if (cancelled || request !== requestId.current) return;
        setSession(existing);
        if (
          existing &&
          !existing.mustChangePassword &&
          (existing.platformAdmin || existing.agencyStatus === "active")
        ) {
          const view = await api.loadWorkspace(existing);
          if (!cancelled && request === requestId.current) setWorkspace(view);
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
      unsubscribe?.();
    };
  }, [api, clearSession]);

  return (
    <DataContext.Provider
      value={{
        api,
        session,
        workspace,
        loading,
        loadStalled,
        error,
        usingHostedBackend,
        signIn: async (input) => {
          await signingOut.current;
          const request = ++requestId.current;
          setError("");
          setWorkspace(null);
          const next = await api.signIn(input);
          if (request !== requestId.current) return;
          ended.current = false;
          setRestored(false);
          setSession(next);
          await refresh(next);
        },
        changePassword: async (currentPassword, nextPassword) => {
          const request = requestId.current;
          setError("");
          await api.changePassword(currentPassword, nextPassword);
          const next = await api.getSession();
          if (request !== requestId.current) return;
          if (!next) {
            clearSession();
            return;
          }
          // The password has already changed. Surface load failures on the
          // workspace screen instead of leaving the password form open.
          await refresh({ ...next, mustChangePassword: false }).catch(() => {});
        },
        signOut,
        deleteAccount: async () => {
          await api.deleteMyAccount();
          clearSession();
        },
        refresh: () => refresh(),
      }}
    >
      {session ? (
        <IdleSession
          key={`${session.agencyId}:${session.userId}`}
          api={api}
          agencyId={session.agencyId}
          restored={restored}
          onSignOut={expireSession}
        >
          {children}
        </IdleSession>
      ) : (
        <Fragment key="signed-out">{children}</Fragment>
      )}
    </DataContext.Provider>
  );
}

export function useData() {
  const value = useContext(DataContext);
  if (!value) throw new Error("useData must be used within DataProvider");
  return value;
}
