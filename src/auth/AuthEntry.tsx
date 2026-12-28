import { useEffect, useLayoutEffect, useState } from "react";
import type { CreateAgencyResult } from "../data/types";
import LoginScreen from "./LoginScreen";
import SetupAgencyScreen from "./SetupAgencyScreen";
import { authModeFromHash, type AuthMode } from "./authEntryRoute";

export default function AuthEntry() {
  const [mode, setMode] = useState<AuthMode>(() => authModeFromHash(window.location.hash));
  const [prefill, setPrefill] = useState<CreateAgencyResult | null>(null);

  // The setup form is reached by its own address (#/setup); following that
  // link while the sign-in screen is up switches screens too.
  useEffect(() => {
    const sync = () => setMode(authModeFromHash(window.location.hash));
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  // A new screen opens at its top, never at the old screen's scroll depth.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [mode]);

  function backToSignIn() {
    if (authModeFromHash(window.location.hash) === "setup") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setMode("signin");
  }

  if (mode === "setup") {
    return (
      <SetupAgencyScreen
        onBack={backToSignIn}
        onCreated={(result) => {
          setPrefill(result);
          backToSignIn();
        }}
      />
    );
  }

  return <LoginScreen prefill={prefill} />;
}
