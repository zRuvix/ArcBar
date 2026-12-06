import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { APPS_READY, AppsWidget, StartWidget } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";
import "../../widgets/widgets.css";

export default function Bar() {
  const { edge } = useEdge();
  const [look] = useAppearance();

  // First open: wait until the apps and their icons are loaded (at most a
  // second), then slide in from the screen edge while the apps and widgets
  // settle in one after another ("is-intro", Bar.css). The intro styles go
  // once it has played, so apps opened later just grow in.
  const [shown, setShown] = useState(false);
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    let raf = 0;
    const show = () => {
      // Two frames: the hidden layout is painted before the slide starts.
      raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => setShown(true))));
    };
    window.addEventListener(APPS_READY, show, { once: true });
    const cap = window.setTimeout(show, 1000);
    return () => {
      window.removeEventListener(APPS_READY, show);
      window.clearTimeout(cap);
      cancelAnimationFrame(raf);
    };
  }, []);
  useEffect(() => {
    if (!shown) return;
    const id = window.setTimeout(() => setIntro(false), 2000);
    return () => window.clearTimeout(id);
  }, [shown]);

  return (
    <div
      className={[
        "stage dock-shell",
        `stage--${edge}`,
        edge === "top" ? "from-top" : "from-bottom",
        !shown && "is-out",
        intro && "is-intro",
        !look.app_tiles && "bare-apps",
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
