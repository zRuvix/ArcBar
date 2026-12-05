import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LiquidGlass } from "./components/LiquidGlass";
import { useAppearance, useEdge } from "./lib/hooks";
import { AppsWidget, BatteryWidget, ClockWidget, StartWidget, TrayButton } from "./Taskbar";
import "./App.css";

/** The bar: Start and apps on the left; app tray, battery and date/time on the right. */
export default function App() {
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
      ]
        .filter(Boolean)
        .join(" ")}
      data-style={look.style}
      style={{ "--focus": look.accent } as React.CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        invoke("show_menu");
      }}
    >
      <LiquidGlass filterId="arcbar-bar-glass" radius={22} className="bar-glass" fallbackBackground="var(--slab)">
        <div className="bar">
          <div className="slot">
            <StartWidget />
          </div>
          <div className="slot">
            <AppsWidget />
          </div>
          <div className="spacer" />
          <div className="slot">
            <TrayButton />
          </div>
          <div className="slot">
            <BatteryWidget />
          </div>
          <div className="slot">
            <ClockWidget />
          </div>
        </div>
      </LiquidGlass>
    </div>
  );
}
