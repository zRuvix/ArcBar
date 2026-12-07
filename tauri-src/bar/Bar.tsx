import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { APPS_READY, AppsWidget, StartWidget, appsAnnounced } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";
import "../../widgets/widgets.css";

/** The opening's length (ms): the pop takes the first quarter, opening out the rest.
 *  Bar.css times the apps and widgets settling in to match. */
const INTRO_MS = 1800;
/** The opening never waits longer than this (ms) for the apps and the glass. */
const READY_CAP_MS = 1500;

export default function Bar() {
  const { edge } = useEdge();
  const [look] = useAppearance();

  // First open: the opening (below) waits until it can run without a hitch.
  // The apps and their icons are in, the glass has finished its heavy first
  // work (decoding the wallpaper, building its map), and the window is on
  // screen. Any of those taking too long never holds the bar back for more
  // than READY_CAP_MS. While it plays the apps and widgets settle in one after
  // another ("is-intro", Bar.css); those styles go once it has played, so
  // apps opened later just grow in.
  const [appsReady, setAppsReady] = useState(appsAnnounced);
  const [glassReady, setGlassReady] = useState(false);
  const [capped, setCapped] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [shown, setShown] = useState(false);
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    const onApps = () => setAppsReady(true);
    const onVisibility = () => setVisible(!document.hidden);
    window.addEventListener(APPS_READY, onApps, { once: true });
    document.addEventListener("visibilitychange", onVisibility);
    // The event may have fired before this listener existed.
    if (appsAnnounced()) setAppsReady(true);
    const cap = window.setTimeout(() => setCapped(true), READY_CAP_MS);
    return () => {
      window.removeEventListener(APPS_READY, onApps);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(cap);
    };
  }, []);
  const ready = visible && ((appsReady && glassReady) || capped);
  useEffect(() => {
    if (!ready || shown) return;
    // Two frames: the closed pill is painted before it opens.
    let raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => setShown(true))));
    return () => cancelAnimationFrame(raf);
  }, [ready, shown]);
  useEffect(() => {
    if (!shown) return;
    const id = window.setTimeout(() => setIntro(false), INTRO_MS + 1000);
    return () => window.clearTimeout(id);
  }, [shown]);

  // The opening: a small round pill pops up in the middle of the screen, then
  // opens out to both ends at once. A clip on the stage, not a stretch, so the
  // rounded ends and the glass never deform; the stage is its own GPU layer
  // while it plays, so the glass isn't redrawn each frame. Played from script
  // with explicit keyframes: the glass sets its own transitions inline, which
  // would override CSS ones.
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    const glass = el?.querySelector<HTMLElement>(".bar-glass");
    if (!shown || !el || !glass) return;
    const s = el.getBoundingClientRect();
    const g = glass.getBoundingClientRect();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Not laid out (no size yet) or reduced motion: just fade in.
    if (reduce || s.width < 1 || g.height < 1) {
      const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      return () => fade.cancel();
    }
    const top = g.top - s.top;
    const bottom = s.bottom - g.bottom;
    const round = g.height / 2;
    // A circle as tall as the bar, in the middle.
    const side = Math.max(0, (s.width - g.height) / 2);
    const pill = `inset(${top}px ${side}px ${bottom}px ${side}px round ${round}px)`;
    // The whole stage: the same as no clip, so the end hands over seamlessly.
    const open = `inset(0px 0px 0px 0px round ${round}px)`;
    el.style.willChange = "transform, opacity, clip-path";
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
    const done = () => {
      el.style.willChange = "";
    };
    animation.finished.then(done, done);
    return () => {
      animation.cancel();
      done();
    };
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
      <LiquidGlass
        filterId="arcbar-bar-glass"
        radius={22}
        className="bar-glass"
        fallbackBackground="var(--slab)"
        onSettled={() => setGlassReady(true)}
      >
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
