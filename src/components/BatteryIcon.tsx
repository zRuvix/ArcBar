import type React from "react";

/** Colour of the fill: green when full on the charger or while charging,
 *  yellow at 30% or less, red at 15% or less. */
export function batteryTone(pct: number, charging: boolean, full = false) {
  return full ? "full" : charging ? "charging" : pct <= 15 ? "hot" : pct <= 30 ? "warm" : "ok";
}

/**
 * Arcbar's one battery drawing (styles in App.css): an outline with a cap,
 * filled to the level, with a bolt while charging. Used on the bar, in the
 * Quick panel and for Bluetooth devices; `scale` shrinks it in place.
 */
export function BatteryIcon({
  pct,
  charging = false,
  full = false,
  scale = 1,
}: {
  pct: number;
  charging?: boolean;
  full?: boolean;
  scale?: number;
}) {
  const level = Math.min(100, Math.max(0, pct));
  return (
    <span
      className={`battery-icon battery--${batteryTone(level, charging, full)}`}
      style={{ "--scale": scale } as React.CSSProperties}
      aria-hidden
    >
      <span className="battery-fill" style={{ width: `${level}%` }} />
      {charging && (
        <svg className="battery-bolt" viewBox="0 0 10 14" width="9" height="12">
          <path d="M6 0 0 8h4l-1 6 7-9H6l1-5z" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}
