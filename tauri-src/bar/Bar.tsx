import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { APPS_READY, AppsWidget, StartWidget } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";
import "../../widgets/widgets.css";

/** The opening's length (ms): the pop takes the first quarter, opening out the rest.
 *  Bar.css times the apps and widgets settling in to match. */
const INTRO_MS = 1800;

export default function Bar() {
  const { edge } = useEdge();
  const [look] = useAppearance();

  // First open: wait until the apps and their icons are loaded (at most a
  // second), then play the opening (below) while the apps and widgets settle
  // in one after another ("is-intro", Bar.css). The intro styles go once it
  // has played, so apps opened later just grow in.
  const [shown, setShown] = useState(false);
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    let raf = 0;
    const show = () => {
      // Two frames: the closed pill is painted before it opens.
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
    const id = window.setTimeout(() => setIntro(false), INTRO_MS + 1000);
    return () => window.clearTimeout(id);
  }, [shown]);

  // The opening: a small round pill pops up in the middle of the screen, then
  // opens out to both ends at once. A clip on the stage, not a stretch, so the
  // rounded ends and the glass never deform; the glass is drawn once and only
  // the clip and a scale animate. Played from script with explicit keyframes:
  // the glass sets its own transitions inline, which would override CSS ones.
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    const glass = el?.querySelector<HTMLElement>(".bar-glass");
    if (!shown || !el || !glass) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      return;
    }
    const s = el.getBoundingClientRect();
    const g = glass.getBoundingClientRect();
    const top = g.top - s.top;
    const bottom = s.bottom - g.bottom;
    const round = g.height / 2;
    // A circle as tall as the bar, in the middle.
    const side = (s.width - g.height) / 2;
    const pill = `inset(${top}px ${side}px ${bottom}px ${side}px round ${round}px)`;
    // The whole stage: the same as no clip, so the end hands over seamlessly.
    const open = `inset(0px 0px 0px 0px round ${round}px)`;
    const animation = el.animate(
      [
        // Pop: the pill springs up from small, softly overshooting.
        { clipPath: pill, transform: "scale(0.55)", opacity: 0, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)" },
        // Open: eases out of the pill, glides, and settles at full width.
        { clipPath: pill, transform: "scale(1)", opacity: 1, offset: 0.25, easing: "cubic-bezier(0.65, 0, 0.35, 1)" },
        { clipPath: open, transform: "scale(1)", opacity: 1 },
      ],
      { duration: INTRO_MS, fill: "backwards" },
    );
    return () => animation.cancel();
  }, [shown]);

  return (
    <div
      ref={stage}
      className={[
        "stage dock-shell",
        `stage--${edge}`,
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
