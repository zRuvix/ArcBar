import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./base.css";
import Bar from "../bar/Bar";
import Settings from "../panels/settings/Settings";
import Menu from "../panels/menu/Menu";
import Preview from "../panels/preview/Preview";
import Today from "../panels/today/Today";
import Quick from "../panels/quick/Quick";
import Toasts from "../panels/toasts/Toasts";
import AiLimitsPanel from "../../widgets/panels/AiLimitsPanel";
import SpotifyPanel from "../../widgets/panels/SpotifyPanel";
import "../../widgets/widgets.css";

// All Arcbar windows share one frontend bundle, including widget panels.
let label = "bar";
try {
  label = getCurrentWindow().label;
} catch {
  /* not running inside Tauri (plain browser preview) */
}
const view = new URLSearchParams(location.search).get("view");
if (view) label = view;

const ROOTS: Record<string, () => React.JSX.Element> = {
  settings: Settings,
  menu: Menu,
  today: Today,
  quick: Quick,
  preview: Preview,
  toasts: Toasts,
  spotify: SpotifyPanel,
  "ai-limits": AiLimitsPanel,
};
const Root = ROOTS[label] ?? Bar;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
