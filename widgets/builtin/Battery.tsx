import { invoke } from "@tauri-apps/api/core";
import { batteryTone } from "../../tauri-src/components/BatteryIcon";
import { isCharged, powerState, useAppearance, usePoll, type Battery } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

/** The battery, which also opens Quick settings. A desktop has no battery,
 *  so there it isn't shown at all: the control button opens the panel. */
/** The Settings preview's battery: a fixed level, nothing polled. */
const DEMO_BATTERY: Battery = { percent: 80, charging: false, plugged: false };

export function BatteryWidget({ demo }: WidgetProps) {
  const polled = usePoll<Battery>(demo ? null : "get_battery", 5_000);
  const b = demo ? DEMO_BATTERY : polled;
  const [look] = useAppearance();
  const pct = b?.percent ?? null;
  if (!b || pct === null) return <></>;
  const title = look.own_quick ? "Quick settings" : "Windows Quick Settings";
  return (
    <button
      className="cell battery is-button"
      aria-label={title}
      title={`${title} · ${pct}% · ${powerState(b)}`}
      onClick={() => !demo && (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
    >
      <TallBattery pct={pct} charging={b.charging} plugged={b.plugged} full={isCharged(b)} />
    </button>
  );
}

/** One wave crest repeated, twice as wide as the tile so it can slide. */
const WAVE = "M0 6 Q 10 0 20 6 T 40 6 T 60 6 T 80 6 V 12 H 0 Z";

/** The bar's battery: a smooth rounded tile that fills from the bottom like
 *  a gauge, its surface a soft double wave, with the level written across
 *  it: a bolt while charging (the waves roll), a plug when plugged in but not
 *  charging. */
function TallBattery({
  pct,
  charging,
  plugged,
  full,
}: {
  pct: number;
  charging: boolean;
  plugged: boolean;
  full: boolean;
}) {
  const level = Math.min(100, Math.max(0, pct));
  return (
    <span
      className={`battery-tall battery--${batteryTone(level, charging, full)}${charging && !full ? " is-charging" : ""}`}
      aria-hidden
    >
      <span className="battery-tall-fill" style={{ height: `${level}%` }}>
        {/* Each wave rolls in a plain element, not on its SVG: Chromium only
            hands animations of HTML elements to the GPU (Bar.css). */}
        <span className="battery-tall-wave battery-tall-wave--back">
          <svg viewBox="0 0 80 12" preserveAspectRatio="none">
            <path d={WAVE} />
          </svg>
        </span>
        <span className="battery-tall-wave">
          <svg viewBox="0 0 80 12" preserveAspectRatio="none">
            <path d={WAVE} />
          </svg>
        </span>
      </span>
      <span className="battery-tall-pct">
        {charging ? (
          <svg viewBox="0 0 10 14" width="7" height="10">
            <path d="M6 0 0 8h4l-1 6 7-9H6l1-5z" fill="currentColor" />
          </svg>
        ) : (
          plugged && (
            <svg viewBox="0 0 12 14" width="8" height="10">
              <path d="M3.5 0v3.5M8.5 0v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M1.5 3.5h9v2.5A4.5 4.5 0 0 1 6 10.5 4.5 4.5 0 0 1 1.5 6z" fill="currentColor" />
              <path d="M6 10.5V14" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          )
        )}
        {level}
      </span>
    </span>
  );
}
