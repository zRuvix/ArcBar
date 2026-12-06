import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { AppsWidget, StartWidget } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";

export default function Bar() {
  const { edge } = useEdge();
  const [look] = useAppearance();

  // Slide in from the screen edge once, like the site dock (1.4s easing).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(true), 60);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div
      className={[
        "stage dock-shell",
        `stage--${edge}`,
        edge === "top" ? "from-top" : "from-bottom",
        !shown && "is-out",
        !look.app_tiles && "bare-apps",
        (look.app_gap ?? 8) <= 4 && "tight-apps",
      ]
        .filter(Boolean)
        .join(" ")}
      data-style={look.style}
      style={{ "--focus": look.accent, "--app-gap": `${look.app_gap ?? 8}px` } as CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        invoke("show_menu");
      }}
    >
      <LiquidGlass filterId="arcbar-bar-glass" radius={22} className="bar-glass" fallbackBackground="var(--slab)">
        <WidgetLayout>
          <div className="slot">
            <StartWidget />
          </div>
          <div className="slot">
            <AppsWidget />
          </div>
        </WidgetLayout>
      </LiquidGlass>
      <BarResize />
    </div>
  );
}
