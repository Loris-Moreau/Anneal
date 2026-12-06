/** main.tsx: entry point. Opens the browser database, mounts the app, and registers the offline service worker in production builds. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IndexedDbStore } from "@anneal/store";
import { App } from "./App";
import { AppProvider } from "./context";
import "./styles.css";

/** The services of the real app: a browser database and the real clock. */
const services = { store: new IndexedDbStore("anneal"), now: () => new Date() };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider services={services}>
      <App />
    </AppProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // Relative URL: the app may be served from a subfolder (GitHub Pages).
  void navigator.serviceWorker.register("./sw.js").catch(() => undefined);
}
