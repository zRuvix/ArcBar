import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./base.css";

// Glisse's glass follows the page's theme: Arcbar is always dark glass.
document.documentElement.dataset.theme = "dark";

// Each WebView loads its own view and the dependencies it uses.
let label = "bar";
try {
  label = getCurrentWindow().label;
} catch {
  /* not running inside Tauri (plain browser preview) */
}
const view = new URLSearchParams(location.search).get("view");
if (view) label = view;

const loadBar = () => import("../bar/Bar");
const roots = new Map<string, () => Promise<{ default: React.ComponentType }>>([
  ["bar", loadBar],
  ["settings", () => import("../panels/settings/Settings")],
  ["menu", () => import("../panels/menu/Menu")],
  ["today", () => import("../panels/today/Today")],
  ["quick", () => import("../panels/quick/Quick")],
  ["preview", () => import("../panels/preview/Preview")],
  ["toasts", () => import("../panels/toasts/Toasts")],
  ["spotify", () => import("../../widgets/panels/SpotifyPanel")],
  ["ai-limits", () => import("../../widgets/panels/AiLimitsPanel")],
]);

void (roots.get(label) ?? loadBar)().then(({ default: Root }) => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>,
  );
});
