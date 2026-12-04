import React from "react";
import ReactDOM from "react-dom/client";
import { startNativeShell } from "./mobile/nativeShell";
import App from "./App";
import PublicEmployeeActivation from "./features/candidates/PublicEmployeeActivation";
import { employeeActivationToken } from "./features/candidates/activation";
import PublicCandidateIntake from "./features/candidates/PublicCandidateIntake";
import { candidateIntakeToken } from "./features/candidates/intake";
import { DataProvider } from "./data/DataProvider";
import ErrorBoundary from "./ErrorBoundary";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./styles.css";
import "./layout.css";
import "./features/signatures/signatures.css";

startNativeShell();
const activationToken = employeeActivationToken(window.location.hash);
const intakeToken = candidateIntakeToken(window.location.hash);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {activationToken ? <PublicEmployeeActivation token={activationToken} /> : intakeToken ? <PublicCandidateIntake token={intakeToken} /> : (
        <DataProvider>
          <App />
        </DataProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>,
);
