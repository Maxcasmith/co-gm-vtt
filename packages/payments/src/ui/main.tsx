import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The web site's look: colour tokens, fonts, base styles, parchment pages, buttons.
import "@web/styles/tokens.css";
import "@web/index.css";
import "@web/styles/parchment.css";
import "./payments.css";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
