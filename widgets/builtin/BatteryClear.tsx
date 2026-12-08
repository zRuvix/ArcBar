import { invoke } from "@tauri-apps/api/core";
import { batteryTone } from "../../tauri-src/components/BatteryIcon";
import { isCharged, powerState, useAppearance, usePoll, type Battery } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

const DEMO: Battery = { percent: 72, charging: true, plugged: true };

/**
 * The battery with nothing behind it: no tile or glass, just the level
 * standing on the bar: a big number over a slim capsule that fills in the
 * battery's colour (green, amber, red), with a bolt that pulses gently
 * while charging. Click for Quick settings. Not shown on PCs without a
 * battery.
 */
export function BatteryClearWidget({ demo }: WidgetProps) {
  const polled = usePoll<Battery>(demo ? null : "get_battery", 5_000);
  const b = demo ? DEMO : polled;
  const [look] = useAppearance();
  const pct = b?.percent ?? null;
  if (!b || pct === null) return <></>;
  const level = Math.min(100, Math.max(0, pct));
  const full = isCharged(b);
  const charging = b.charging && !full;
  const title = look.own_quick ? "Quick settings" : "Windows Quick Settings";
  return (
    <button
      className={`cell battery-clear is-button battery--${batteryTone(level, b.charging, full)}${charging ? " is-charging" : ""}`}
      aria-label={title}
      title={`${level}% · ${powerState(b)}\n${title}`}
      onClick={() => !demo && (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
    >
      <span className="bc-top">
        {charging && (
          <svg className="bc-bolt" viewBox="0 0 10 14" width="9" height="12" aria-hidden>
            <path d="M6 0 0 8h4l-1 6 7-9H6l1-5z" fill="currentColor" />
          </svg>
        )}
        <b className="bc-pct">{level}</b>
        <small>%</small>
      </span>
      <span className="bc-capsule" aria-hidden>
        <span style={{ width: `${level}%` }} />
      </span>
    </button>
  );
}
