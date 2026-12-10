import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { onLivePicture } from "../shared/liveBackdrop";
import { useWallpaperBackdrop } from "../shared/wallpaper";
import { APPS_READY, AppsWidget, StartWidget, appsAnnounced } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";
import "../../widgets/widgets.css";

/** The opening's length (ms): the pop takes the first quarter, opening out the rest. */
const INTRO_MS = 1800;
/** When the real bar starts fading in over the opening's stand-in (ms).
 *  Bar.css starts the apps and widgets settling in from here. */
const GLASS_IN_MS = 1450;
/** The opening never waits longer than this (ms) for the apps and the glass. */
const READY_CAP_MS = 1500;

export default function Bar() {
  const { edge } = useEdge();
  const [look] = useAppearance();
  // Settings › Appearance › Wallpaper behind widgets (Bar.css paints it).
  const wallpaper = useWallpaperBackdrop(look.widget_wallpaper);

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
    const id = window.setTimeout(() => setIntro(false), INTRO_MS + 1500);
    return () => window.clearTimeout(id);
  }, [shown]);

  // The opening: the Start button pops up first in a snug pill, then the bar
  // opens out from it to its full length, and the real bar fades in over it.
  //
  // The real bar is far too heavy to animate frame by frame (the refraction
  // filter, blurred widget cells, masks, shadows), so a stand-in plays the
  // motion: one plain element in the theme's tint and the glass's shape, with
  // nothing to filter, so revealing it costs next to nothing. A clip, not a
  // stretch, so its rounded ends never deform. The real bar is drawn once and
  // only fades in (opacity, done on the GPU) once the stand-in is open.
  // Played from script: the glass sets its own transitions inline, which
  // would override CSS ones.
  const stage = useRef<HTMLDivElement>(null);

  // Live glass: the widgets' cut-outs (Bar.css) show the same picture of
  // what's behind the bar as the glass, set straight on the stage as each one
  // arrives; without one they fall back to the wallpaper.
  useEffect(
    () =>
      onLivePicture((p) => {
        const el = stage.current;
        if (!el) return;
        const names = ["--live-image", "--live-size", "--live-pos", "--live-repeat"];
        if (!p) return names.forEach((name) => el.style.removeProperty(name));
        const at = (v: number, from: number) => `${(v - from) / p.dpr}px`;
        el.style.setProperty("--live-image", `url(${p.url})`);
        el.style.setProperty("--live-size", `${p.area.w / p.dpr}px ${p.area.h / p.dpr}px`);
        el.style.setProperty("--live-pos", `${at(p.area.x, p.origin.x)} ${at(p.area.y, p.origin.y)}`);
        el.style.setProperty("--live-repeat", "no-repeat");
      }),
    [],
  );

  useLayoutEffect(() => {
    const el = stage.current;
    const glass = el?.querySelector<HTMLElement>(".bar-glass");
    if (!shown || !el || !glass) return;
    const s = el.getBoundingClientRect();
    const g = glass.getBoundingClientRect();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Not laid out (no size yet) or reduced motion: just fade in.
    if (reduce || s.width < 1 || g.width < 1 || g.height < 1) {
      const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      return () => fade.cancel();
    }

    const radius = Math.min(parseFloat(getComputedStyle(glass).borderTopLeftRadius) || 22, g.height / 2);
    const shape = document.createElement("div");
    shape.className = "intro-shape";
    shape.setAttribute("aria-hidden", "true");
    Object.assign(shape.style, {
      left: `${g.left - s.left}px`,
      top: `${g.top - s.top}px`,
      width: `${g.width}px`,
      height: `${g.height}px`,
      borderRadius: `${radius}px`,
    });
    // First in the stage, so the real bar draws over it as it fades in.
    el.prepend(shape);

    // The pill: a snug rounded cap around the Start button (the glass's own
    // inset all round), or a small pill in the middle if there's no button.
    const start = glass.querySelector<HTMLElement>(".tile.start");
    const b = start?.getBoundingClientRect();
    let left: number, right: number;
    if (b && b.width > 0) {
      const pad = Math.max(0, (g.height - b.height) / 2);
      left = Math.max(0, b.left - g.left - pad);
      right = Math.max(0, g.right - b.right - pad);
    } else {
      left = right = Math.max(0, g.width / 2 - radius);
    }
    const pill = `inset(0px ${right}px 0px ${left}px round ${radius}px)`;
    const open = `inset(0px 0px 0px 0px round ${radius}px)`;
    // The pop grows from the Start button, not the middle of the bar.
    shape.style.transformOrigin = `${left + (g.width - left - right) / 2}px 50%`;

    // A copy of the Start button rides on the stand-in, so it's on screen
    // first; it stays until the real bar (and its own button) has faded in.
    let ghost: HTMLElement | null = null;
    if (start && b && b.width > 0) {
      ghost = start.cloneNode(true) as HTMLElement;
      ghost.className = `${start.className} intro-start`;
      ghost.setAttribute("aria-hidden", "true");
      ghost.tabIndex = -1;
      Object.assign(ghost.style, {
        left: `${b.left - s.left}px`,
        top: `${b.top - s.top}px`,
        width: `${b.width}px`,
        height: `${b.height}px`,
      });
      el.append(ghost);
    }

    const popMs = INTRO_MS * 0.25;
    const pop: Keyframe[] = [
      { transform: "scale(0.55)", opacity: 0 },
      { transform: "scale(1)", opacity: 1 },
    ];
    const popTiming = { duration: popMs, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)", fill: "both" } as const;
    const animations = [
      // Pop: the Start button and its cap spring up, softly overshooting…
      shape.animate(pop, popTiming),
      ...(ghost ? [ghost.animate(pop, popTiming)] : []),
      // …then the bar opens out from it: eases out, glides, settles.
      shape.animate([{ clipPath: pill }, { clipPath: open }], {
        delay: popMs,
        duration: INTRO_MS - popMs,
        easing: "cubic-bezier(0.65, 0, 0.35, 1)",
        fill: "both",
      }),
      // The real bar fades in over the stand-in as it finishes opening…
      glass.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: GLASS_IN_MS,
        duration: 420,
        easing: "ease-out",
        fill: "backwards",
      }),
      // …and the stand-in goes once the bar covers it.
      shape.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: GLASS_IN_MS + 420,
        duration: 200,
        fill: "forwards",
      }),
    ];
    glass.style.willChange = "opacity";
    let alive = true;
    const finish = () => {
      if (!alive) return;
      alive = false;
      animations.forEach((a) => a.cancel());
      shape.remove();
      ghost?.remove();
      glass.style.willChange = "";
    };
    Promise.all(animations.map((a) => a.finished)).then(finish, finish);
    return finish;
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
        wallpaper && "widget-wallpaper",
      ]
        .filter(Boolean)
        .join(" ")}
      data-style={look.style}
      style={{ ...wallpaper, "--focus": look.accent, "--app-gap": `${look.app_gap ?? 8}px` } as CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        invoke("show_menu");
      }}
    >
      <LiquidGlass
        filterId="arcbar-bar-glass"
        radius={26}
        frost={0.8}
        className="bar-glass"
        fallbackBackground="var(--slab)"
        live={look.live_glass}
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
