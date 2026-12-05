import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Accessibility,
  Airplane,
  Bluetooth,
  ChevronLeft,
  ChevronRight,
  Devices,
  Headphones,
  Keyboard,
  Laptop,
  Mobile,
  Moon,
  Screencast,
  Setting2,
  Sound,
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
/** bluetooth.rs `Device`. */
type BtDevice = {
  id: string;
  name: string;
  kind: "audio" | "peripheral" | "phone" | "computer" | "other";
  connected: boolean;
  battery: number | null;
  can_connect: boolean;
};
type Page = "main" | "bluetooth";

/**
 * Quick panel (click the battery). Connections as orbs (tap to toggle, the
 * label opens their page), brightness and volume as liquid capsules you drag
 * anywhere on, shortcuts as chips. Pages slide sideways at a fixed height.
 */
export default function Quick() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [s, setS] = useState<State | null>(null);
  const [page, setPage] = useState<Page>("main");
  const battery = usePoll<Battery>("get_battery", 15_000);
  const root = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [mainH, setMainH] = useState<number | null>(null);
  const showNext = useRef(false);
  const open = useRef(false);
  const [armed, setArmed] = useState(false);
  const [play, setPlay] = useState(0);
  const [opens, setOpens] = useState(0);

  const load = () => invoke<State>("quick_state").then(setS).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  useEvent("quick-opened", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    open.current = true;
    setPage("main");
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

  // The main page sets the panel's height; other pages fit inside it, so
  // sliding between pages never resizes the window.
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setMainH(el.offsetHeight));
    ro.observe(el);
    setMainH(el.offsetHeight);
    return () => ro.disconnect();
  }, [s === null]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !s || mainH === null) return;
    const show = showNext.current;
    showNext.current = false;
    const done = invoke("fit_quick", { width: el.offsetWidth, height: el.offsetHeight, show });
    if (show)
      done.finally(() => {
        setArmed(false);
        setPlay((n) => n + 1);
      });
  }, [s === null, mainH, opens]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (page !== "main") setPage("main");
      else invoke("toggle_quick");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page]);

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
      <div className={`qk-pages is-${page}`} style={{ height: mainH ?? undefined }}>
        {/* ---------------------------------------------------- main page */}
        <section ref={mainRef} className="qk-page" aria-hidden={page !== "main"} inert={page !== "main"}>
          <div key={`play-${play}`} className="qk-stack">
            <div className="qk-orbs" style={{ "--i": 0 } as React.CSSProperties}>
              {s.wifi !== null && (
                <Orb
                  icon={s.wifi ? Wifi : WifiOff}
                  label="Wi-Fi"
                  status={s.wifi ? (s.wifi_name ?? "Not connected") : "Off"}
                  on={s.wifi}
                  onToggle={() => radio("wifi", !s.wifi)}
                  onOpen={() => system("ms-settings:network-wifi")}
                />
              )}
              {s.bluetooth !== null && (
                <Orb
                  icon={Bluetooth}
                  label="Bluetooth"
                  status={s.bluetooth ? "On" : "Off"}
                  on={s.bluetooth}
                  onToggle={() => radio("bluetooth", !s.bluetooth)}
                  onOpen={() => setPage("bluetooth")}
                />
              )}
              <Orb
                icon={Airplane}
                label="Flight mode"
                status={s.flight ? "On" : "Off"}
                on={s.flight}
                onToggle={() => radio("all", s.flight)}
              />
            </div>

            <div className="qk-capsules" style={{ "--i": 1 } as React.CSSProperties}>
              {s.brightness !== null && (
                <Capsule
                  title="Brightness"
                  icon={<Duo icon={Sun} size={18} />}
                  value={s.brightness}
                  onChange={(v) => {
                    setS((p) => p && { ...p, brightness: v });
                    invoke("set_brightness", { level: v });
                  }}
                />
              )}
              {s.volume !== null && (
                <Capsule
                  title="Volume"
                  icon={<Duo icon={VolIcon} size={18} />}
                  iconTitle={s.muted ? "Unmute" : "Mute"}
                  onIcon={() => {
                    setS((p) => p && { ...p, muted: !p.muted });
                    invoke("set_mute", { muted: !s.muted });
                  }}
                  value={s.muted ? 0 : vol}
                  dim={s.muted}
                  onChange={(v) => {
                    setS((p) => p && { ...p, volume: v / 100, muted: v === 0 ? p.muted : false });
                    invoke("set_volume", { level: v / 100 });
                  }}
                />
              )}
            </div>

            <div className="qk-chips" style={{ "--i": 2 } as React.CSSProperties}>
              <Chip icon={Moon} label="Night light" onClick={() => system("ms-settings:nightlight")} />
              <Chip icon={Accessibility} label="Accessibility" onClick={() => system("ms-settings:easeofaccess")} />
              <Chip icon={Screencast} label="Project" onClick={() => system("project")} />
              <Chip icon={Sound} label="Sound" onClick={() => system("ms-settings:sound")} />
            </div>

            <footer className="qk-foot" style={{ "--i": 3 } as React.CSSProperties}>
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
        </section>

        {/* ---------------------------------------------------- Bluetooth page */}
        <section className="qk-page" aria-hidden={page !== "bluetooth"} inert={page !== "bluetooth"}>
          <BluetoothPage
            active={page === "bluetooth"}
            on={!!s.bluetooth}
            onBack={() => setPage("main")}
            onToggle={(on) => radio("bluetooth", on)}
            onSettings={() => system("ms-settings:bluetooth")}
          />
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ orbs */

function Orb({
  icon,
  label,
  status,
  on,
  onToggle,
  onOpen,
}: {
  icon: typeof Wifi;
  label: string;
  status: string;
  on: boolean;
  onToggle: () => void;
  onOpen?: () => void;
}) {
  return (
    <div className={`qk-orb${on ? " is-on" : ""}`}>
      <button className="qk-orb-ball" onClick={onToggle} aria-pressed={on} title={`${label}: ${on ? "on" : "off"}`}>
        <span className="qk-orb-glow" aria-hidden />
        <Duo icon={icon} size={22} />
      </button>
      {onOpen ? (
        <button className="qk-orb-label is-link" onClick={onOpen} title={`${label} details`}>
          <span className="qk-orb-name">
            {label}
            <ChevronRight size={12} />
          </span>
          <span className="qk-orb-status">{status}</span>
        </button>
      ) : (
        <span className="qk-orb-label">
          <span className="qk-orb-name">{label}</span>
          <span className="qk-orb-status">{status}</span>
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ capsules */

/** A thick slider: drag (or click) anywhere on it. Sends at most ~16 updates
 *  a second while dragging and the final value on release. */
function Capsule({
  title,
  icon,
  iconTitle,
  onIcon,
  value,
  dim,
  onChange,
}: {
  title: string;
  icon: React.ReactNode;
  iconTitle?: string;
  onIcon?: () => void;
  value: number;
  dim?: boolean;
  onChange: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const last = useRef(0);
  const shown = drag ?? value;

  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * 100);
  };
  const send = (v: number, force = false) => {
    const now = performance.now();
    if (force || now - last.current > 60) {
      last.current = now;
      onChange(v);
    }
  };

  return (
    <div
      ref={ref}
      className={`qk-capsule${dim ? " is-dim" : ""}${drag !== null ? " is-dragging" : ""}`}
      style={{ "--v": `${shown}%` } as React.CSSProperties}
      role="slider"
      tabIndex={0}
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const v = at(e.clientX);
        setDrag(v);
        send(v, true);
      }}
      onPointerMove={(e) => {
        if (drag === null) return;
        const v = at(e.clientX);
        setDrag(v);
        send(v);
      }}
      onPointerUp={(e) => {
        if (drag === null) return;
        send(at(e.clientX), true);
        setDrag(null);
      }}
      onKeyDown={(e) => {
        const step =
          e.key === "ArrowRight" || e.key === "ArrowUp" ? 5 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -5 : 0;
        if (step) send(Math.min(100, Math.max(0, value + step)), true);
      }}
    >
      <span className="qk-fill" aria-hidden />
      {onIcon ? (
        <button
          className="qk-cap-icon is-button"
          title={iconTitle}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onIcon}
        >
          {icon}
        </button>
      ) : (
        <span className="qk-cap-icon">{icon}</span>
      )}
      <span className="qk-cap-title">{title}</span>
      <span className="qk-cap-value">{shown}</span>
    </div>
  );
}

function Chip({ icon: Icon, label, onClick }: { icon: typeof Moon; label: string; onClick: () => void }) {
  return (
    <button className="qk-chip" onClick={onClick}>
      <Icon weight="Filled" size={15} />
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------ Bluetooth */

const KIND_ICON: Record<BtDevice["kind"], typeof Devices> = {
  audio: Headphones,
  peripheral: Keyboard,
  phone: Mobile,
  computer: Laptop,
  other: Devices,
};

function BluetoothPage({
  active,
  on,
  onBack,
  onToggle,
  onSettings,
}: {
  active: boolean;
  on: boolean;
  onBack: () => void;
  onToggle: (on: boolean) => void;
  onSettings: () => void;
}) {
  const [devices, setDevices] = useState<BtDevice[] | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [entered, setEntered] = useState(0); // replays the cards' slide-in on every visit

  const load = () =>
    invoke<BtDevice[]>("bt_devices")
      .then(setDevices)
      .catch(() => setDevices([]));
  useEffect(() => {
    if (!active) return;
    setEntered((n) => n + 1);
    load();
    const id = window.setInterval(load, 2000); // follow connections while the page is open
    return () => window.clearInterval(id);
  }, [active, on]);

  const act = (d: BtDevice) => {
    if (!d.can_connect) return onSettings();
    setFailed(null);
    setBusy((b) => ({ ...b, [d.id]: true }));
    invoke<boolean>("bt_connect", { id: d.id, on: !d.connected })
      .then((ok) => !ok && setFailed(d.id))
      .finally(() => {
        // Give the device a moment to (dis)connect, then show the real state.
        window.setTimeout(() => {
          load();
          setBusy((b) => ({ ...b, [d.id]: false }));
        }, 1800);
      });
  };

  const connected = devices?.filter((d) => d.connected) ?? [];
  const paired = devices?.filter((d) => !d.connected) ?? [];
  const row = (d: BtDevice, i: number) => {
    const Icon = KIND_ICON[d.kind];
    const working = busy[d.id];
    const status =
      failed === d.id
        ? "Couldn't reach it"
        : working
          ? d.connected
            ? "Disconnecting…"
            : "Connecting…"
          : d.connected
            ? "Connected"
            : "Not connected";
    return (
      <div
        key={d.id}
        className={`qk-row${d.connected ? " is-connected" : ""}${working ? " is-working" : ""}`}
        style={{ "--i": i } as React.CSSProperties}
      >
        <span className="qk-row-icon">
          <Icon weight="Filled" size={16} />
        </span>
        <span className="qk-row-text">
          <span className="qk-row-name">{d.name}</span>
          <span className="qk-row-status">
            {status}
            {d.connected && d.battery !== null && !working && (
              <span className="qk-row-batt" title="Battery">
                <span className="qk-batt">
                  <span style={{ width: `${d.battery}%` }} />
                </span>
                {d.battery}%
              </span>
            )}
          </span>
        </span>
        <button
          className={`qk-row-btn${d.connected ? " is-ghost" : ""}`}
          disabled={working}
          onClick={() => act(d)}
        >
          {working ? (
            <span className="qk-spinner" aria-hidden />
          ) : !d.can_connect ? (
            "Settings"
          ) : d.connected ? (
            "Disconnect"
          ) : (
            "Connect"
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="qk-sub">
      <header className="qk-sub-head">
        <button className="qk-icon-btn" onClick={onBack} title="Back">
          <ChevronLeft size={18} />
        </button>
        <span className="qk-sub-title">Bluetooth</span>
        <button
          className={`qk-switch${on ? " is-on" : ""}`}
          role="switch"
          aria-checked={on}
          title={on ? "Turn off" : "Turn on"}
          onClick={() => onToggle(!on)}
        >
          <span />
        </button>
      </header>

      {/* Hero: the radio itself — faint rings ripple out while it's on. */}
      <div className={`qk-hero${on ? " is-on" : ""}`}>
        <span className="qk-hero-orb">
          <i />
          <i />
          <i />
          <Bluetooth weight="Filled" size={20} />
        </span>
        <span className="qk-hero-text">
          {!on
            ? "Bluetooth is off"
            : devices === null
              ? "Looking for your devices…"
              : devices.length === 0
                ? "No paired devices"
                : `${devices.length} paired · ${connected.length} connected`}
        </span>
        {!on && (
          <button className="qk-pill-btn" onClick={() => onToggle(true)}>
            Turn on
          </button>
        )}
      </div>

      {on && devices !== null && devices.length > 0 && (
        <div className="qk-lists" key={entered}>
          {connected.length > 0 && (
            <div className="qk-group">
              <span className="qk-group-label">Connected</span>
              <div className="qk-list">{connected.map((d, i) => row(d, i))}</div>
            </div>
          )}
          {paired.length > 0 && (
            <div className="qk-group">
              <span className="qk-group-label">Paired</span>
              <div className="qk-list">{paired.map((d, i) => row(d, i + connected.length))}</div>
            </div>
          )}
        </div>
      )}

      <button className="qk-link qk-sub-more" onClick={onSettings}>
        More Bluetooth settings
      </button>
    </div>
  );
}
