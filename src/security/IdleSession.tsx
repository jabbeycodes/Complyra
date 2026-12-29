import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ComplyraApi } from "../data";
import { isNativeApp } from "../mobile/native";
import { readLastActivity, writeLastActivity } from "../mobile/nativeShell";
import BrandLoader from "../components/BrandLoader";
import InactivityGuard from "./InactivityGuard";
import { DEFAULT_IDLE_TIMEOUT_MINUTES } from "./inactivity";

const POLICY_REFRESH_MS = 30_000;

const IdlePolicyContext = createContext<{
  minutes: number | null;
  ready: boolean;
  save: (minutes: number | null) => Promise<void>;
} | null>(null);

export function useIdlePolicy() {
  return useContext(IdlePolicyContext);
}

export default function IdleSession({
  api, agencyId, restored, onSignOut, children,
}: {
  api: ComplyraApi;
  agencyId: string;
  restored: boolean;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [policy, setPolicy] = useState<{ minutes: number | null }>();
  const [initialActivity] = useState(() => restored && isNativeApp() ? readLastActivity() : Date.now());
  const lastWrite = useRef(0);
  const revision = useRef(0);

  useEffect(() => {
    async function load() {
      const request = ++revision.current;
      try {
        const minutes = await api.getIdleTimeout(agencyId);
        if (request === revision.current) setPolicy({ minutes });
      } catch {
        // Keep enforcing the last known policy during temporary outages.
        if (request === revision.current) setPolicy((current) => current ?? { minutes: DEFAULT_IDLE_TIMEOUT_MINUTES });
      }
    }
    function onVisible() {
      if (document.visibilityState === "visible") void load();
    }
    void load();
    const timer = window.setInterval(load, POLICY_REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ++revision.current;
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [api, agencyId]);

  async function save(minutes: number | null) {
    await api.setIdleTimeout(agencyId, minutes);
    ++revision.current;
    setPolicy({ minutes });
  }

  const rememberActivity = useCallback((time: number) => {
    if (isNativeApp() && time - lastWrite.current >= 1000) {
      writeLastActivity(time);
      lastWrite.current = time;
    }
  }, []);

  // A native restore has a previous clock to evaluate before showing records.
  if (restored && isNativeApp() && !policy) return <BrandLoader status="Loading workspace…" />;

  const minutes = policy ? policy.minutes : DEFAULT_IDLE_TIMEOUT_MINUTES;
  return (
    <IdlePolicyContext.Provider value={{ minutes, ready: Boolean(policy), save }}>
      <InactivityGuard
        minutes={minutes}
        initialActivity={initialActivity}
        onActivity={rememberActivity}
        onSignOut={onSignOut}
      >
        {children}
      </InactivityGuard>
    </IdlePolicyContext.Provider>
  );
}
