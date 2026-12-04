import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import PublicCandidateIntake from "./features/candidates/PublicCandidateIntake";
import { candidateIntakeToken } from "./features/candidates/intake";
import { DataProvider } from "./data/DataProvider";
import ErrorBoundary from "./ErrorBoundary";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./styles.css";
import "./layout.css";
import "./features/signatures/signatures.css";

const intakeToken = candidateIntakeToken(window.location.hash);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {intakeToken ? <PublicCandidateIntake token={intakeToken} /> : (
        <DataProvider>
          <App />
        </DataProvider>
      )}
    </ErrorBoundary>
  </React.StrictMode>,
);
