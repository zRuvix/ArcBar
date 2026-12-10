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

  // The opening: the Start button pops up in a snug pill in the middle of the
  // screen, then the bar opens out to both ends at once while the button
  // glides to its place, and the real bar fades in over it.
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

    // The pill, in the middle of the bar: a snug rounded cap around the Start
    // button (the glass's own inset all round), or the glass's rounded ends
    // put together if there's no button.
    const start = glass.querySelector<HTMLElement>(".tile.start");
    const b = start?.getBoundingClientRect();
    const cap = b && b.width > 0 ? b.width + Math.max(0, g.height - b.height) : radius * 2;
    const side = Math.max(0, (g.width - cap) / 2);
    const pill = `inset(0px ${side}px 0px ${side}px round ${radius}px)`;
    const open = `inset(0px 0px 0px 0px round ${radius}px)`;

    // A copy of the Start button pops up in the pill, in the middle, then
    // rides the pill's left edge out to its own place as the bar opens (the
    // same easing and timing, so it keeps the same inset from that edge all
    // the way). It stays until the real bar, and its own button, has faded in.
    let ghost: HTMLElement | null = null;
    // From its own place to the middle of the bar.
    const toMiddle = b ? g.left + g.width / 2 - (b.left + b.width / 2) : 0;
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
    const popTiming = { duration: popMs, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)", fill: "both" } as const;
    const openTiming = { delay: popMs, duration: INTRO_MS - popMs, easing: "cubic-bezier(0.65, 0, 0.35, 1)" };
    const animations = [
      // Pop: the pill and the Start button in it spring up in the middle,
      // softly overshooting…
      shape.animate(
        [
          { transform: "scale(0.55)", opacity: 0 },
          { transform: "scale(1)", opacity: 1 },
        ],
        popTiming,
      ),
      ...(ghost
        ? [
            ghost.animate(
              [
                { transform: `translateX(${toMiddle}px) scale(0.55)`, opacity: 0 },
                { transform: `translateX(${toMiddle}px) scale(1)`, opacity: 1 },
              ],
              popTiming,
            ),
            // (Forwards only: while it waits, the pop above holds it.)
            ghost.animate([{ transform: `translateX(${toMiddle}px)` }, { transform: "translateX(0px)" }], {
              ...openTiming,
              fill: "forwards",
            }),
          ]
        : []),
      // …then the bar opens out to both ends at once: eases out, glides, settles.
      shape.animate([{ clipPath: pill }, { clipPath: open }], { ...openTiming, fill: "both" }),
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
