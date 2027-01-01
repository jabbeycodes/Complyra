import React, { useSyncExternalStore } from "react";
import ReactDOM from "react-dom/client";
import { startNativeShell } from "./mobile/nativeShell";
import App from "./App";
import { installLeaveGuard } from "./navigation/leaveGuard";
import { installScrollPlace } from "./navigation/scrollPlace";
import PublicEmployeeActivation from "./features/candidates/PublicEmployeeActivation";
import PublicCandidateIntake from "./features/candidates/PublicCandidateIntake";
import PublicFamilyActivation from "./features/family/PublicFamilyActivation";
import PublicCoverSheet from "./features/coverSheet/PublicCoverSheet";
import { publicRoute } from "./publicRoutes";
import { DataProvider } from "./data/DataProvider";
import ErrorBoundary from "./ErrorBoundary";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./styles.css";
import "./layout.css";
import "./chrome.css";
import "./features/signatures/signatures.css";

startNativeShell();
installLeaveGuard();
installScrollPlace();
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
  return publicRoute(hash) ? hash : "";
}

function ApplicationRoot() {
  const hash = useSyncExternalStore(subscribePublicRoutes, publicRouteSnapshot);
  const route = publicRoute(hash);
  if (route?.kind === "family") return <PublicFamilyActivation key={hash} token={route.token} />;
  if (route?.kind === "activation") return <PublicEmployeeActivation key={route.token} token={route.token} />;
  if (route?.kind === "candidate") return <PublicCandidateIntake key={route.token} token={route.token} />;
  if (route?.kind === "cover") return <PublicCoverSheet key={route.token} token={route.token} />;
  return <DataProvider><App /></DataProvider>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ApplicationRoot />
    </ErrorBoundary>
  </React.StrictMode>,
);
