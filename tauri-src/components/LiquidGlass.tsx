import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import { useWallpaperState, wallpaperRect } from "../shared/wallpaper";
import "./dock.css";

// Liquid glass for a transparent desktop window.
//
// backdrop-filter can't see the desktop from inside a transparent
// WebView, so the glass draws its own backdrop: the desktop wallpaper
// (src/lib/wallpaper.ts), placed exactly where Windows draws it, then
// kept sharp, bent at the rim like a thick lens and split slightly by
// colour at the edge. On top: the style tint, a specular rim (bright
// at the top and the two ends; hidden: no outlines) and an inner glow
// (hidden: no glow anywhere).
//
// The displacement-map idea comes from shuding/liquid-glass (MIT,
// https://github.com/shuding/liquid-glass, Shu Ding, 2025); the map here
// bends only the bevel, the way a real glass edge does.
//
// Each instance needs its own filter id.

/** Lens geometry for an element of this size. Liquid glass is a thick,
 *  rounded slab: what's behind bends across its whole depth, hardest at the
 *  edge, and stays clear only along its middle. */
function glassMetrics(height: number) {
  const bend = Math.min(height * 0.55, 36); // max pixels pulled in at the very edge
  const margin = Math.ceil(bend + 4); // backdrop bleed past the edge
  return { bend, margin };
}

// Displacement map for the backdrop layer (the element plus `margin` on
// every side). Inside the rim, each pixel samples from further out along
// the edge normal, strongest at the edge and following a circular bevel
// profile, so the centre stays clear and the edge squeezes in what lies
// just outside it.
/** How far (CSS px) real wallpaper extends past each side of the glass. The
 *  rim may only pull pixels from inside that area: anything beyond is empty
 *  (off-screen, or letterboxing around the wallpaper), and sampling it splits
 *  the colour channels into a dark fringe line along that edge. */
export type Room = { left: number; right: number; top: number; bottom: number };

function refractionMap(
  width: number,
  height: number,
  radius: number,
  margin: number,
  bend: number,
  room: Room,
) {
  const lw = width + margin * 2;
  const lh = height + margin * 2;
  const canvas = document.createElement("canvas");
  canvas.width = lw;
  canvas.height = lh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const data = new Uint8ClampedArray(lw * lh * 4);
  const r = Math.min(radius, width / 2, height / 2);
  // The curved part of the slab: most of the way to the middle, so the bar
  // reads as one rounded lens rather than flat glass with a bent rim.
  const bevel = Math.max(4, Math.min(height / 2, width / 2) * 0.92);
  const hx = width / 2 - r;
  const hy = height / 2 - r;
  const scale = bend * 2; // map 0..1 ↔ -bend..+bend
  // The sampled point (pixel + offset) must stay inside the wallpaper, in layer coords.
  const minX = margin - Math.max(0, room.left);
  const maxX = margin + width + Math.max(0, room.right);
  const minY = margin - Math.max(0, room.top);
  const maxY = margin + height + Math.max(0, room.bottom);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const i = (y * lw + x) * 4;
      // Pixel centre relative to the element's centre.
      const px = x + 0.5 - margin - width / 2;
      const py = y + 0.5 - margin - height / 2;
      const qx = Math.abs(px) - hx;
      const qy = Math.abs(py) - hy;
      let dist: number; // signed distance to the edge, negative inside
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        dist = len - r;
        nx = (qx / len) * Math.sign(px);
        ny = (qy / len) * Math.sign(py);
      } else if (qx > qy) {
        dist = qx - r;
        nx = Math.sign(px);
      } else {
        dist = qy - r;
        ny = Math.sign(py);
      }
      let dx = 0;
      let dy = 0;
      const depth = -dist;
      if (depth >= 0 && depth < bevel) {
        const t = 1 - depth / bevel;
        // A convex surface: barely bent in the middle, more and more towards
        // the edge, steepest right at it (circle, softened into a power curve).
        const mag = bend * (0.55 * (1 - Math.sqrt(1 - t * t)) + 0.45 * t * t * t);
        dx = nx * mag;
        dy = ny * mag;
        const sx = x + 0.5;
        const sy = y + 0.5;
        dx = Math.min(Math.max(dx, minX - sx), maxX - sx);
        dy = Math.min(Math.max(dy, minY - sy), maxY - sy);
      }
      data[i] = (dx / scale + 0.5) * 255;
      data[i + 1] = (dy / scale + 0.5) * 255;
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(new ImageData(data, lw, lh), 0, 0);
  return { dataUrl: canvas.toDataURL(), scale, width: lw, height: lh };
}

/** Offset from the page origin, ignoring transforms (the slide-in). */
function pageOffset(el: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x, y };
}

// feColorMatrix values that keep one colour channel (R, G or B), opaque.
const KEEP_CHANNEL = [
  "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
  "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
  "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
];

export function LiquidGlass({
  filterId,
  radius,
  className = "",
  fallbackBackground = "rgba(0, 0, 0, 0.28)",
  onSettled,
  wallpaper = true,
  frost = 0,
  children,
}: {
  filterId: string;
  radius: number;
  className?: string;
  fallbackBackground?: string;
  /** Called once the glass looks the way it will: refracting the wallpaper,
   *  or plain because there's no wallpaper to show. Heavy first-time work
   *  (decoding the wallpaper, building the map) is done by then. */
  onSettled?: () => void;
  /** Show the desktop wallpaper through the glass (default); false = the tint alone. */
  wallpaper?: boolean;
  /** Frost the wallpaper behind the glass by this many px, as Glisse's
   *  regular glass does. 0 keeps it sharp. */
  frost?: number;
  children: ReactNode;
}) {
  const glassRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [map, setMap] = useState<ReturnType<typeof refractionMap>>(null);
  const [backdrop, setBackdrop] = useState<CSSProperties | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const { wall: found, settled: wallSettled } = useWallpaperState();
  const wall = wallpaper ? found : null;
  const [hovering, setHovering] = useState(false);
  const [prefersReducedMotion] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  const { margin } = glassMetrics(size.height || 26);

  // Rebuild the map when the element's size settles (debounced 150ms).
  useEffect(() => {
    const el = glassRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let timer: number | null = null;
    const update = () => {
      const width = Math.max(1, Math.round(el.offsetWidth));
      const height = Math.max(1, Math.round(el.offsetHeight));
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => setSize({ width, height }), 150);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  // The map needs the size and how much wallpaper surrounds the glass.
  useEffect(() => {
    if (!size.width || !size.height || !room) {
      setMap(null);
      return;
    }
    const m = glassMetrics(size.height);
    setMap(refractionMap(size.width, size.height, radius, m.margin, m.bend, room));
  }, [size.width, size.height, radius, room?.left, room?.right, room?.top, room?.bottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Line the wallpaper up with the real desktop behind the window.
  useEffect(() => {
    const el = glassRef.current;
    if (!wall || !el) {
      setBackdrop(null);
      setRoom(null);
      return;
    }
    let alive = true;
    const win = getCurrentWindow();
    const place = async () => {
      try {
        const [pos, mon] = await Promise.all([win.innerPosition(), primaryMonitor()]);
        if (!alive || !mon) return;
        // Device px per CSS px, page zoom included (the bar's size zooms it),
        // so the wallpaper lines up at any bar size.
        const sf = window.devicePixelRatio || 1;
        const r = wallpaperRect(wall, {
          x: mon.position.x,
          y: mon.position.y,
          w: mon.size.width,
          h: mon.size.height,
        });
        const off = pageOffset(el);
        // Backdrop layer's top-left on screen, in physical pixels.
        const lx = pos.x + (off.x - margin) * sf;
        const ly = pos.y + (off.y - margin) * sf;
        // Wallpaper actually drawn on this monitor, and the glass, on screen (physical px).
        const mx0 = mon.position.x;
        const my0 = mon.position.y;
        const mx1 = mx0 + mon.size.width;
        const my1 = my0 + mon.size.height;
        const wx0 = r.repeat ? mx0 : Math.max(mx0, r.x);
        const wy0 = r.repeat ? my0 : Math.max(my0, r.y);
        const wx1 = r.repeat ? mx1 : Math.min(mx1, r.x + r.w);
        const wy1 = r.repeat ? my1 : Math.min(my1, r.y + r.h);
        const gx0 = pos.x + off.x * sf;
        const gy0 = pos.y + off.y * sf;
        const gx1 = gx0 + el.offsetWidth * sf;
        const gy1 = gy0 + el.offsetHeight * sf;
        // 1px safety so rounding never reaches the empty edge.
        const fit = (v: number) => Math.max(0, Math.floor(v / sf) - 1);
        setRoom({ left: fit(gx0 - wx0), right: fit(wx1 - gx1), top: fit(gy0 - wy0), bottom: fit(wy1 - gy1) });
        setBackdrop({
          backgroundImage: `url(${wall.url})`,
          backgroundSize: `${r.w / sf}px ${r.h / sf}px`,
          backgroundPosition: `${(r.x - lx) / sf}px ${(r.y - ly) / sf}px`,
          backgroundRepeat: r.repeat ? "repeat" : "no-repeat",
        });
      } catch {
        if (alive) {
          setBackdrop(null);
          setRoom(null);
        }
      }
    };
    place();
    const unlisten = [win.onMoved(place), win.onResized(place), win.onScaleChanged(place)];
    // A new page zoom changes the pixel ratio without moving the window.
    window.addEventListener("resize", place);
    return () => {
      alive = false;
      window.removeEventListener("resize", place);
      unlisten.forEach((p) => p.then((f) => f()).catch(() => {}));
    };
  }, [wall, margin, size.width, size.height]);

  const refracting = backdrop !== null && map !== null;

  const settledOnce = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  useEffect(() => {
    if (settledOnce.current || !(refracting || (wallSettled && !wall))) return;
    settledOnce.current = true;
    onSettledRef.current?.();
  }, [refracting, wallSettled, wall]);
  const style: CSSProperties = {
    borderRadius: radius,
    boxShadow: hovering
      ? "0 8px 22px rgba(0, 0, 0, 0.22), 0 1px 3px rgba(0, 0, 0, 0.18)"
      : "0 4px 14px rgba(0, 0, 0, 0.18), 0 1px 2px rgba(0, 0, 0, 0.14)",
    transition: prefersReducedMotion
      ? "none"
      : hovering
        ? "box-shadow 700ms ease-out"
        : "box-shadow 1400ms cubic-bezier(0.22, 1, 0.36, 1)",
  };

  return (
    <div
      ref={glassRef}
      className={`lg-root ${className}`}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      style={style}
    >
      {/* The refracted desktop. */}
      {refracting && (
        <div
          aria-hidden="true"
          className="lg-backdrop"
          style={{
            ...backdrop,
            inset: -margin,
            // Liquid glass is clear: the picture stays crisp so the lens reads.
            // A whisper of blur first (if any) keeps fine noise from shimmering.
            filter: `${frost ? `blur(${frost}px) ` : ""}url(#${filterId}) saturate(1.25) brightness(1.05)`,
          }}
        />
      )}
      {/* Style tint (dock style: liquid, iOS, black…). */}
      <div aria-hidden="true" className="lg-tint" style={{ background: fallbackBackground }} />
      {/* Light falling on the top of the slab: a soft sheen, never a line. */}
      <div aria-hidden="true" className="lg-sheen" />
      {/* Light caught by the bevel. */}
      <div aria-hidden="true" className="lg-glow" />
      <div aria-hidden="true" className="lg-rim" />
      <div className="lg-content">{children}</div>
      {/* Bend (per colour channel, for a hint of dispersion) → saturate. */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ position: "absolute", width: 0, height: 0, pointerEvents: "none" }}
      >
        <defs>
          {map && (
            <filter
              id={filterId}
              filterUnits="userSpaceOnUse"
              primitiveUnits="userSpaceOnUse"
              colorInterpolationFilters="sRGB"
              x={0}
              y={0}
              width={map.width}
              height={map.height}
            >
              <feImage
                x={0}
                y={0}
                width={map.width}
                height={map.height}
                preserveAspectRatio="none"
                href={map.dataUrl}
                result="map"
              />
              {([1, 0.9, 0.8] as const).map((k, c) => (
                <feDisplacementMap
                  key={`d${c}`}
                  in="SourceGraphic"
                  in2="map"
                  xChannelSelector="R"
                  yChannelSelector="G"
                  scale={map.scale * k}
                  result={`d${c}`}
                />
              ))}
              {[0, 1, 2].map((c) => (
                <feColorMatrix
                  key={`c${c}`}
                  in={`d${c}`}
                  type="matrix"
                  values={KEEP_CHANNEL[c]}
                  result={`c${c}`}
                />
              ))}
              <feBlend in="c0" in2="c1" mode="screen" result="rg" />
              <feBlend in="rg" in2="c2" mode="screen" result="rgb" />
              <feColorMatrix in="rgb" type="saturate" values="1.45" />
            </filter>
          )}
        </defs>
      </svg>
    </div>
  );
}
