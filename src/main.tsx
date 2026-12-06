import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import Settings from "./Settings";
import Menu from "./Menu";
import Preview from "./Preview";
import Today from "./Today";
import Quick from "./Quick";

// One bundle, six windows: the bar, its menu, the Today and Quick panels (Quick
// also lists background apps), window previews and settings.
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
};
const Root = ROOTS[label] ?? App;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
