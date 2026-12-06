import { invoke } from "@tauri-apps/api/core";
import { useAppearance } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

/** Opens the control panel (Quick settings, which also lists the background
 *  apps that used to sit behind the tray arrow). Its icon is two switches,
 *  one on and one off. Saved in the bar layout as "tray". */
export function ControlButton({ demo }: WidgetProps) {
  const [look] = useAppearance();
  return (
    <button
      className="tile tile--small control-button"
      onClick={() => !demo && (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
      title="Control panel"
    >
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
        <rect className="cc-track is-on" x="2" y="3.5" width="20" height="7.5" rx="3.75" />
        <circle className="cc-knob" cx="18.25" cy="7.25" r="2.4" />
        <rect className="cc-track" x="2" y="13" width="20" height="7.5" rx="3.75" />
        <circle className="cc-knob is-off" cx="5.75" cy="16.75" r="2.4" />
      </svg>
    </button>
  );
}
