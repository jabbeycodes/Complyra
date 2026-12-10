import React, { useSyncExternalStore } from "react";
import ReactDOM from "react-dom/client";
import { startNativeShell } from "./mobile/nativeShell";
import App from "./App";
import PublicEmployeeActivation from "./features/candidates/PublicEmployeeActivation";
import { employeeActivationToken } from "./features/candidates/activation";
import PublicCandidateIntake from "./features/candidates/PublicCandidateIntake";
import PublicFamilyActivation from "./features/family/PublicFamilyActivation";
import { familyActivationRoute } from "./data/familyAccess";
import { candidateIntakeToken } from "./features/candidates/intake";
import { DataProvider } from "./data/DataProvider";
import ErrorBoundary from "./ErrorBoundary";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./styles.css";
import "./layout.css";
import "./chrome.css";
import "./features/signatures/signatures.css";

startNativeShell();
function subscribePublicRoutes(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

function publicRouteSnapshot() {
  const hash = window.location.hash;
  return employeeActivationToken(hash) || candidateIntakeToken(hash) || familyActivationRoute(hash) ? hash : "";
}

function ApplicationRoot() {
  const hash = useSyncExternalStore(subscribePublicRoutes, publicRouteSnapshot);
  const activationToken = employeeActivationToken(hash);
  const intakeToken = candidateIntakeToken(hash);
  // Any family-activate address — whole or cut short — opens the family
  // page, which explains a broken link instead of showing staff sign-in.
  const family = familyActivationRoute(hash);
  if (family) return <PublicFamilyActivation key={hash} token={family.token} />;
  if (activationToken) return <PublicEmployeeActivation key={activationToken} token={activationToken} />;
  if (intakeToken) return <PublicCandidateIntake key={intakeToken} token={intakeToken} />;
  return <DataProvider><App /></DataProvider>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ApplicationRoot />
    </ErrorBoundary>
  </React.StrictMode>,
);
