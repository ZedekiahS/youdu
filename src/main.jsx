import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./Shell.jsx";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import "./product.css";
import "./workspace.css";
import "./today.css";
import "./nutrition-view.css";
import "./progress-view.css";
import "./training-view.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

// Offline use and "add to home screen" need https; on plain http the browser
// does not offer service workers, so nothing changes there.
if (import.meta.env.PROD && window.isSecureContext && "serviceWorker" in navigator)
  window.addEventListener("load", async () => {
    try {
      await navigator.serviceWorker.register("/sw.js");
      // The app itself is stored first, then the food library in the background.
      await navigator.serviceWorker.ready;
      (await import("./offline-library.js")).keepLibraryOffline();
    } catch {
      // Without offline storage the app still works online.
    }
  });
