import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./Shell.jsx";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import "./product.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
