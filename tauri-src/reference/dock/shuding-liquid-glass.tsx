"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

// Shared Liquid Glass wrapper, from shuding/liquid-glass (MIT,
// https://github.com/shuding/liquid-glass, Shu Ding, 2025).
//
// That repo is NOT a component or an npm package — it is a
// copy-paste console demo that creates one draggable glass pane.
// So only its Shader displacement-map algorithm is reused here:
// the same smoothStep / roundedRectSDF fragment from its demo
// generates a canvas displacement map for the wrapped element's
// actual size, which an SVG feDisplacementMap then applies
// through backdrop-filter. The demo's draggable-pane creation,
// fixed centring and z-index 9999 are deliberately NOT carried
// over.
//
// Each instance needs its own filter id (dock and Discord card
// are both on the home page, and a shared id would give the
// second element the first one's displacement map, sized wrong).
// Before the client-side map is ready, the wrapper falls back
// to a plain blur + the caller's fallbackBackground, so the
// server-rendered HTML still looks like a frosted card.
//
// PRO interactive animations (no tilt — tilt was tried and
// reverted at the user's request, commit 9e83697, because it
// did not feel PRO): instead, mouse-driven liquid effects that
// never move the element itself, so there is no layout shift
// and no ResizeObserver loop:
// - Click ripple: on pointer-down, two concentric rings expand
//   from the press point like a drop in water (second ring
//   delayed 150ms), clipped to the glass shape by overflow.
// - Hover sweep: on mouse-enter, a diagonal liquid sheen band
//   sweeps once across the glass (1.4s, site easing).
// - Hover shadow: while the mouse is over the glass, the shadow
//   deepens (700ms in, 1.4s out), on top of the existing
//   mouse-following shine.
// All three are pointer-events-none overlays, so clicks and
// taps still reach the content underneath. Reduced-motion
// users get none of them (guarded in JS, plus a CSS
// animation-none fallback in globals.css).

function shudingSmoothStep(a: number, b: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return clamped * clamped * (3 - 2 * clamped);
}

function shudingLength(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

function shudingRoundedRectSDF(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): number {
  const qx = Math.abs(x) - width + radius;
  const qy = Math.abs(y) - height + radius;
  return (
    Math.min(Math.max(qx, qy), 0) +
    shudingLength(Math.max(qx, 0), Math.max(qy, 0)) -
    radius
  );
}

// Returns the displacement map as a data URL plus the
// feDisplacementMap scale, for an element of the given size.
function shudingDisplacementMap(
  width: number,
  height: number,
): { dataUrl: string; scale: number } | null {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const data = new Uint8ClampedArray(width * height * 4);
  const rawValues: number[] = [];
  let maxScale = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    // Demo fragment, unchanged: bend strongest in the middle,
    // fading to nothing at the edges.
    const ix = x / width - 0.5;
    const iy = y / height - 0.5;
    const distanceToEdge = shudingRoundedRectSDF(ix, iy, 0.3, 0.2, 0.6);
    const displacement = shudingSmoothStep(0.8, 0, distanceToEdge - 0.15);
    const scaled = shudingSmoothStep(0, 1, displacement);
    const posX = ix * scaled + 0.5;
    const posY = iy * scaled + 0.5;
    const dx = posX * width - x;
    const dy = posY * height - y;
    maxScale = Math.max(maxScale, Math.abs(dx), Math.abs(dy));
    rawValues.push(dx, dy);
  }
  maxScale *= 0.5;
  let index = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = rawValues[index++] / maxScale + 0.5;
    const g = rawValues[index++] / maxScale + 0.5;
    data[i] = r * 255;
    data[i + 1] = g * 255;
    data[i + 2] = 0;
    data[i + 3] = 255;
  }
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  return { dataUrl: canvas.toDataURL(), scale: maxScale };
}

export function LiquidGlass({
  filterId,
  radius,
  className = "",
  fallbackBackground = "rgba(0, 0, 0, 0.28)",
  children,
}: {
  filterId: string;
  radius: number;
  className?: string;
  fallbackBackground?: string;
  children: ReactNode;
}) {
  const glassRef = useRef<HTMLDivElement | null>(null);
  const [glassSize, setGlassSize] = useState({ width: 0, height: 0 });
  const [glassMap, setGlassMap] = useState<{
    dataUrl: string;
    scale: number;
  } | null>(null);
  // Mouse-following specular shine, in % across the element.
  const [shine, setShine] = useState<{ x: number; y: number } | null>(
    null,
  );
  // Click ripples and the hover sweep. Ripples are removed by
  // the delayed ring's animationend (no timeouts to leak on
  // unmount); the sweep is removed by its own animationend.
  const [ripples, setRipples] = useState<
    { id: number; x: number; y: number }[]
  >([]);
  const [sweep, setSweep] = useState<number | null>(null);
  // Lazy initializer, not an effect (setting state synchronously
  // in an effect is a lint error): on the server window is
  // undefined so this is false, on the client it reads the real
  // preference before any hover can happen.
  const [prefersReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const el = glassRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Debounced 150ms: the AI Usage model table animates its
    // height open over 1.4s, so an undebounced observer would
    // regenerate the (large) displacement map on every animation
    // frame and stutter the animation. The old map stays in
    // place until the new one is ready, so the glass never
    // disappears mid-animation.
    let timer: number | null = null;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setGlassSize({ width, height });
        setGlassMap(shudingDisplacementMap(width, height));
      }, 150);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const hovering = shine !== null && !prefersReducedMotion;
  const style: CSSProperties = {
    borderRadius: radius,
    // Deepens on hover, glides back on leave. Inline style, not
    // a Tailwind utility, so the global div transition rule in
    // globals.css cannot override it (the dock-shell trap).
    boxShadow: hovering
      ? "0 10px 28px rgba(0, 0, 0, 0.35), 0 -10px 25px inset rgba(0, 0, 0, 0.15)"
      : "0 4px 8px rgba(0, 0, 0, 0.25), 0 -10px 25px inset rgba(0, 0, 0, 0.15)",
    transition: prefersReducedMotion
      ? "none"
      : hovering
        ? "box-shadow 700ms ease-out"
        : "box-shadow 1400ms cubic-bezier(0.22, 1, 0.36, 1)",
    backdropFilter: glassMap
      ? `url(#${filterId}) blur(0.25px) contrast(1.2) brightness(1.05) saturate(1.1)`
      : "blur(16px) saturate(150%)",
    background: glassMap ? "transparent" : fallbackBackground,
  };

  return (
    <div
      ref={glassRef}
      className={`relative overflow-hidden ${className}`}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setShine({
          x: ((event.clientX - rect.left) / rect.width) * 100,
          y: ((event.clientY - rect.top) / rect.height) * 100,
        });
      }}
      onMouseEnter={() => {
        if (!prefersReducedMotion) setSweep(Date.now());
      }}
      onMouseLeave={() => setShine(null)}
      onPointerDown={(event) => {
        if (prefersReducedMotion) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const ripple = {
          id: Date.now() + Math.random(),
          x: ((event.clientX - rect.left) / rect.width) * 100,
          y: ((event.clientY - rect.top) / rect.height) * 100,
        };
        setRipples((prev) => [...prev, ripple]);
      }}
      style={style}
    >
      {/* Specular shine that follows the cursor across the glass. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: shine ? 1 : 0,
          background: shine
            ? `radial-gradient(circle at ${shine.x}% ${shine.y}%, rgba(255, 255, 255, 0.22), transparent 60%)`
            : undefined,
        }}
      />
      <div className="relative z-10">{children}</div>
      {/* Hover sweep: one diagonal liquid sheen band, once per
          mouse entry, removed by its animationend. */}
      {sweep !== null && (
        <span
          key={sweep}
          aria-hidden="true"
          className="liquid-sweep pointer-events-none absolute inset-y-0 left-0 z-20 w-2/5"
          onAnimationEnd={() => setSweep(null)}
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.14), transparent)",
          }}
        />
      )}
      {/* Click ripples: two concentric rings per press, the
          second delayed 150ms like a water echo. The delayed
          ring's animationend removes the whole ripple. */}
      {ripples.map((ripple) => (
        <span key={ripple.id} aria-hidden="true" className="contents">
          <span
            aria-hidden="true"
            className="liquid-ripple pointer-events-none absolute z-20 aspect-square w-[200%] rounded-full border border-white/35"
            style={{
              left: `${ripple.x}%`,
              top: `${ripple.y}%`,
              background:
                "radial-gradient(circle, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.10) 40%, transparent 65%)",
            }}
          />
          <span
            aria-hidden="true"
            className="liquid-ripple pointer-events-none absolute z-20 aspect-square w-[200%] rounded-full border border-white/35"
            onAnimationEnd={() =>
              setRipples((prev) =>
                prev.filter((r) => r.id !== ripple.id),
              )
            }
            style={{
              left: `${ripple.x}%`,
              top: `${ripple.y}%`,
              animationDelay: "150ms",
              background:
                "radial-gradient(circle, rgba(255, 255, 255, 0.20) 0%, rgba(255, 255, 255, 0.08) 40%, transparent 65%)",
            }}
          />
        </span>
      ))}
      {/* Displacement filter, fed by the canvas map above. 0x0
          and absolute so it takes no layout space; the
          backdrop-filter on the wrapper references it by id. */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{
          position: "absolute",
          width: 0,
          height: 0,
          pointerEvents: "none",
        }}
      >
        <defs>
          <filter
            id={filterId}
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
            x={0}
            y={0}
            width={glassSize.width}
            height={glassSize.height}
          >
            {glassMap && (
              <>
                <feImage
                  width={glassSize.width}
                  height={glassSize.height}
                  href={glassMap.dataUrl}
                  result="map"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="map"
                  xChannelSelector="R"
                  yChannelSelector="G"
                  scale={glassMap.scale}
                />
              </>
            )}
          </filter>
        </defs>
      </svg>
    </div>
  );
}
