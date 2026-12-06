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
import "../../widgets/widgets.css";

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
const Root = ROOTS[label] ?? Bar;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
