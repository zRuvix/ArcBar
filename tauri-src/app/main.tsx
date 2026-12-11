import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./base.css";
import { installTooltips } from "../shared/tooltip";

// Glisse's glass follows the page's theme: Arcbar is always dark glass.
document.documentElement.dataset.theme = "dark";

const simHost = /^\/sim\/?$/.test(location.pathname) && !new URLSearchParams(location.search).get("view");
if (simHost) {
  void import("../sim/Desktop").then(({ default: Root }) => {
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        <Root />
      </React.StrictMode>,
    );
  });
} else {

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
  ["toasts", () => import("../panels/toasts/Toasts")],
  ["tip", () => import("../panels/tip/Tip")],
  ["spotify", () => import("../../widgets/panels/SpotifyPanel")],
  ["ai-limits", () => import("../../widgets/panels/AiLimitsPanel")],
  ["cleaner", () => import("../../widgets/panels/CleanerPanel")],
]);

// Arcbar's own tooltips everywhere. The bar has no room to draw one, so its
// tips open in their own window; the tooltip window itself needs none.
if (label !== "tip") installTooltips(label === "bar" ? "window" : "page");

  void (roots.get(label) ?? loadBar)().then(({ default: Root }) => {
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        <Root />
      </React.StrictMode>,
    );
  });
}
