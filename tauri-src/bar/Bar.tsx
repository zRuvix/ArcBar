import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BarResize } from "./BarResize";
import { LiquidGlass } from "../components/LiquidGlass";
import { useAppearance, useEdge } from "../shared/hooks";
import { onLivePicture, pictureUrl, type LivePicture } from "../shared/liveBackdrop";
import { useWallpaperBackdrop } from "../shared/wallpaper";
import { APPS_READY, AppsWidget, StartWidget, appsAnnounced } from "./Taskbar";
import { WidgetLayout } from "./WidgetLayout";
import "./Bar.css";
import "./themes.css";
import "../../widgets/widgets.css";

/** The opening's length (ms): the pop takes the first quarter, opening out the
 *  rest. Bar.css starts the apps and widgets settling in at 1.5 s, as it ends. */
const INTRO_MS = 1800;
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

  // The opening: a drop of the bar's own liquid glass springs up in the middle
  // of the screen with the Start button in it, then opens out to both ends at
  // once while the button glides to its place. No fade, no stand-in: it's the
  // real glass, lens and all, from the first frame.
  //
  // The glass is clipped to the pill as it opens (a clip, not a stretch, so
  // its rounded ends never deform), and the layers drawing its shadows
  // (dock.css) are the pill's size meanwhile, so the shadow wraps the pill
  // all round. Glisse's checks pause meanwhile
  // (vite.config.ts): seeing the clip, they'd let go of the lens. Played from
  // script: the glass sets its own transitions inline, which would override
  // CSS ones.
  const stage = useRef<HTMLDivElement>(null);

  // Live glass: the widgets' cut-outs (Bar.css) show the same picture of
  // what's behind the bar as the glass, set straight on the stage; without
  // one they fall back to the wallpaper. They're small and frosted, so up to
  // 10 a second is plenty (the glass itself takes every picture), each
  // decoded before it's shown so they never flash.
  useEffect(() => {
    const names = ["--live-image", "--live-size", "--live-pos", "--live-repeat"];
    let shown: string | null = null;
    let latest: LivePicture | null = null;
    let busy = false;
    let last = 0;
    let timer = 0;
    const apply = async () => {
      timer = 0;
      const p = latest;
      const el = stage.current;
      if (!el || busy) return;
      if (!p) {
        names.forEach((name) => el.style.removeProperty(name));
        if (shown) URL.revokeObjectURL(shown);
        shown = null;
        return;
      }
      busy = true;
      last = performance.now();
      const url = pictureUrl(p);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (latest === null) return URL.revokeObjectURL(url);
        const at = (v: number, from: number) => `${(v - from) / p.dpr}px`;
        el.style.setProperty("--live-image", `url(${url})`);
        el.style.setProperty("--live-size", `${p.area.w / p.dpr}px ${p.area.h / p.dpr}px`);
        el.style.setProperty("--live-pos", `${at(p.area.x, p.origin.x)} ${at(p.area.y, p.origin.y)}`);
        el.style.setProperty("--live-repeat", "no-repeat");
        if (shown) URL.revokeObjectURL(shown);
        shown = url;
      } catch {
        URL.revokeObjectURL(url);
      } finally {
        busy = false;
        if (latest !== p) schedule();
      }
    };
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(() => void apply(), Math.max(0, 100 - (performance.now() - last)));
    };
    const stop = onLivePicture((p) => {
      latest = p;
      schedule();
    });
    return () => {
      stop();
      window.clearTimeout(timer);
      if (shown) URL.revokeObjectURL(shown);
    };
  }, []);

  useLayoutEffect(() => {
    const el = stage.current;
    const glass = el?.querySelector<HTMLElement>(".bar-glass");
    const body = glass?.querySelector<HTMLElement>(".lg-clip");
    if (!shown || !el || !glass || !body) return;
    const s = el.getBoundingClientRect();
    const g = glass.getBoundingClientRect();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Not laid out (no size yet) or reduced motion: just fade in.
    if (reduce || s.width < 1 || g.width < 1 || g.height < 1) {
      const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
      return () => fade.cancel();
    }

    // The pill, in the middle of the bar: a snug rounded cap around the Start
    // button (the glass's own inset all round), or the glass's rounded ends
    // put together if there's no button.
    const radius = Math.min(parseFloat(getComputedStyle(glass).borderTopLeftRadius) || 22, g.height / 2);
    const start = glass.querySelector<HTMLElement>(".tile.start");
    const b = start?.getBoundingClientRect();
    const cap = b && b.width > 0 ? b.width + Math.max(0, g.height - b.height) : radius * 2;
    const side = Math.max(0, (g.width - cap) / 2);

    // A copy of the Start button pops up in the pill, in the middle, then
    // rides the pill's left edge out to its own place as the bar opens (the
    // same easing and timing, so it keeps the same inset from that edge all
    // the way), landing on the real one just as the glass reveals it.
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
    // A spring: up from a small drop, softly overshooting.
    const popTiming = { duration: popMs, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)" };
    const openTiming = { delay: popMs, duration: INTRO_MS - popMs, easing: "cubic-bezier(0.65, 0, 0.35, 1)" };
    // The pill from the first frame until it has opened: the glass clipped to
    // it, the shadows' layers sized to it.
    const inset = (px: number) => `inset(0px ${px}px 0px ${px}px round ${radius}px)`;
    const shadow = (pseudoElement: string) =>
      glass.animate(
        [
          { left: `${side}px`, right: `${side}px` },
          { left: "0px", right: "0px" },
        ],
        { ...openTiming, fill: "backwards", pseudoElement },
      );
    window.dispatchEvent(new Event("arcbar-glisse-hold"));
    const animations = [
      // Pop: the glass and the Start button in it spring up in the middle…
      glass.animate([{ transform: "scale(0.2)" }, { transform: "scale(1)" }], { ...popTiming, fill: "backwards" }),
      ...(ghost
        ? [
            ghost.animate(
              [{ transform: `translateX(${toMiddle}px) scale(0.2)` }, { transform: `translateX(${toMiddle}px) scale(1)` }],
              { ...popTiming, fill: "both" },
            ),
            // (Forwards only: while it waits, the pop above holds it.)
            ghost.animate([{ transform: `translateX(${toMiddle}px)` }, { transform: "translateX(0px)" }], {
              ...openTiming,
              fill: "forwards",
            }),
          ]
        : []),
      // …then it opens out to both ends at once: eases out, glides, settles.
      body.animate([{ clipPath: inset(side) }, { clipPath: inset(0) }], { ...openTiming, fill: "backwards" }),
      shadow("::before"),
      shadow("::after"),
    ];
    glass.style.willChange = "transform";
    let alive = true;
    const finish = () => {
      if (!alive) return;
      alive = false;
      animations.forEach((a) => a.cancel());
      ghost?.remove();
      glass.style.willChange = "";
      window.dispatchEvent(new Event("arcbar-glisse-release"));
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
