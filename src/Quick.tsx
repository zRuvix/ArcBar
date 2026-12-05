import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Accessibility,
  Airplane,
  Bluetooth,
  ChevronRight,
  Moon,
  Screencast,
  Setting2,
  Sun,
  VolumeHigh,
  VolumeLow,
  VolumeMute,
  Wifi,
  WifiOff,
} from "reicon-react";
import { Duo } from "./lib/Duo";
import { useAppearance, useEdge, useEvent, usePoll, type Battery } from "./lib/hooks";
import "./App.css";
import "./Menu.css";
import "./Quick.css";

/** quick.rs `State`. */
type State = {
  volume: number | null;
  muted: boolean;
  brightness: number | null;
  wifi: boolean | null;
  wifi_name: string | null;
  bluetooth: boolean | null;
  flight: boolean;
};

/**
 * Quick panel (click the battery): Wi-Fi, Bluetooth, flight mode, brightness
 * and volume, controlled directly (quick.rs). Things Windows offers no API for
 * open the matching Settings page.
 */
export default function Quick() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [s, setS] = useState<State | null>(null);
  const battery = usePoll<Battery>("get_battery", 15_000);
  const root = useRef<HTMLDivElement>(null);
  const showNext = useRef(false);
  const open = useRef(false);
  const [armed, setArmed] = useState(false);
  const [play, setPlay] = useState(0);
  const [opens, setOpens] = useState(0); // each open re-measures, which shows the window

  const load = () => invoke<State>("quick_state").then(setS).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  useEvent("quick-opened", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    open.current = true;
    setArmed(true);
    showNext.current = true;
    setOpens((n) => n + 1);
    load();
  });

  // While open, follow changes made elsewhere (volume keys, Windows' own panel).
  useEffect(() => {
    const id = window.setInterval(() => open.current && load(), 1500);
    const onBlur = () => (open.current = false);
    window.addEventListener("blur", onBlur);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !s) return;
    const fit = () => {
      const show = showNext.current;
      showNext.current = false;
      const done = invoke("fit_quick", { width: el.offsetWidth, height: el.offsetHeight, show });
      if (show)
        done.finally(() => {
          setArmed(false);
          setPlay((n) => n + 1);
        });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [s === null, opens]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && invoke("toggle_quick");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const radio = (kind: "wifi" | "bluetooth" | "all", on: boolean) => {
    // Show the change at once; confirm with the real state afterwards.
    setS((p) =>
      p &&
      (kind === "wifi"
        ? { ...p, wifi: on, flight: on ? false : p.flight }
        : kind === "bluetooth"
          ? { ...p, bluetooth: on, flight: on ? false : p.flight }
          : { ...p, flight: !on, wifi: p.wifi === null ? null : on, bluetooth: p.bluetooth === null ? null : on }),
    );
    invoke("set_radio", { kind, on }).finally(() => window.setTimeout(load, 300));
  };
  const system = (target: string) => invoke("open_system", { target });

  if (!s) return <div ref={root} className="menu quick" />;

  const vol = Math.round((s.volume ?? 0) * 100);
  const VolIcon = s.muted || vol === 0 ? VolumeMute : vol < 50 ? VolumeLow : VolumeHigh;

  return (
    <div
      ref={root}
      className={`menu quick quick--from-${edge}${armed ? " is-armed" : ""}`}
      style={{ "--accent": look.accent } as React.CSSProperties}
    >
      <div key={`play-${play}`} className="qk-stack">
        <div className="qk-tiles" style={{ "--i": 0 } as React.CSSProperties}>
          {s.wifi !== null && (
            <Tile
              icon={s.wifi ? Wifi : WifiOff}
              label="Wi-Fi"
              sub={s.wifi ? (s.wifi_name ?? "Not connected") : "Off"}
              on={s.wifi}
              onToggle={() => radio("wifi", !s.wifi)}
              onMore={() => system("ms-settings:network-wifi")}
            />
          )}
          {s.bluetooth !== null && (
            <Tile
              icon={Bluetooth}
              label="Bluetooth"
              sub={s.bluetooth ? "On" : "Off"}
              on={s.bluetooth}
              onToggle={() => radio("bluetooth", !s.bluetooth)}
              onMore={() => system("ms-settings:bluetooth")}
            />
          )}
          <Tile
            icon={Airplane}
            label="Flight mode"
            sub={s.flight ? "On" : "Off"}
            on={s.flight}
            onToggle={() => radio("all", s.flight)}
          />
          <Tile icon={Moon} label="Night light" sub="Settings" onToggle={() => system("ms-settings:nightlight")} />
          <Tile
            icon={Accessibility}
            label="Accessibility"
            sub="Settings"
            onToggle={() => system("ms-settings:easeofaccess")}
          />
          <Tile icon={Screencast} label="Project" sub="Displays" onToggle={() => system("project")} />
        </div>

        <div className="qk-sliders" style={{ "--i": 1 } as React.CSSProperties}>
          {s.brightness !== null && (
            <Slider
              icon={<Duo icon={Sun} size={20} />}
              title="Brightness"
              value={s.brightness}
              onChange={(v) => {
                setS((p) => p && { ...p, brightness: v });
                invoke("set_brightness", { level: v });
              }}
            />
          )}
          {s.volume !== null && (
            <Slider
              icon={
                <button
                  className="qk-icon-btn"
                  title={s.muted ? "Unmute" : "Mute"}
                  onClick={() => {
                    setS((p) => p && { ...p, muted: !p.muted });
                    invoke("set_mute", { muted: !s.muted });
                  }}
                >
                  <Duo icon={VolIcon} size={20} />
                </button>
              }
              title="Volume"
              value={s.muted ? 0 : vol}
              dim={s.muted}
              onChange={(v) => {
                setS((p) => p && { ...p, volume: v / 100, muted: v === 0 ? p.muted : false });
                invoke("set_volume", { level: v / 100 });
              }}
              more={() => system("ms-settings:sound")}
            />
          )}
        </div>

        <footer className="qk-foot" style={{ "--i": 2 } as React.CSSProperties}>
          {battery && battery.percent !== null && (
            <button className="qk-battery" onClick={() => system("ms-settings:batterysaver")} title="Battery settings">
              <span className={`qk-batt${battery.charging ? " is-charging" : ""}`}>
                <span style={{ width: `${battery.percent}%` }} />
              </span>
              {battery.percent}%{battery.charging ? " · charging" : ""}
            </button>
          )}
          <button className="qk-link qk-windows" onClick={() => invoke("system_panel", { kind: "quick" })}>
            Windows panel
          </button>
          <button className="qk-icon-btn" title="All settings" onClick={() => system("ms-settings:")}>
            <Setting2 weight="Filled" size={18} />
          </button>
        </footer>
      </div>
    </div>
  );
}

function Tile({
  icon,
  label,
  sub,
  on,
  onToggle,
  onMore,
}: {
  icon: typeof Wifi;
  label: string;
  sub: string;
  on?: boolean;
  onToggle: () => void;
  onMore?: () => void;
}) {
  return (
    <div className={`qk-tile${on ? " is-on" : ""}`}>
      <button className="qk-main" onClick={onToggle} aria-pressed={on}>
        <Duo icon={icon} size={20} />
        <span className="qk-text">
          <span className="qk-label">{label}</span>
          <span className="qk-sub">{sub}</span>
        </span>
      </button>
      {onMore && (
        <button className="qk-more" onClick={onMore} title={`${label} settings`}>
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

/** A slider that sends at most ~16 updates a second while dragging, and the final value on release. */
function Slider({
  icon,
  title,
  value,
  dim,
  onChange,
  more,
}: {
  icon: React.ReactNode;
  title: string;
  value: number;
  dim?: boolean;
  onChange: (v: number) => void;
  more?: () => void;
}) {
  const last = useRef(0);
  const pending = useRef<number | null>(null);
  const send = (v: number, force = false) => {
    const now = performance.now();
    if (force || now - last.current > 60) {
      last.current = now;
      pending.current = null;
      onChange(v);
    } else {
      pending.current = v;
    }
  };
  return (
    <div className={`qk-slider${dim ? " is-dim" : ""}`} title={title}>
      <span className="qk-slider-icon">{icon}</span>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        style={{ "--v": `${value}%` } as React.CSSProperties}
        aria-label={title}
        onChange={(e) => send(Number(e.target.value))}
        onPointerUp={() => pending.current !== null && send(pending.current, true)}
        onKeyUp={(e) => send(Number((e.target as HTMLInputElement).value), true)}
      />
      <span className="qk-value">{value}</span>
      {more && (
        <button className="qk-more qk-more--flat" onClick={more} title={`${title} settings`}>
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}
