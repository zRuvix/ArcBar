import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass, Slider as GlassSlider, Spinner, Switch } from "glisse";
import { I, type Icon } from "../../shared/icons";
import { BatteryIcon } from "../../components/BatteryIcon";
import { PanelSurface } from "../../components/PanelSurface";
import { isCharged, powerState, useAppearance, useEdge, usePoll, usePopupEvent, type Battery } from "../../shared/hooks";
import { WifiPage } from "./WifiPage";
import "../../bar/Bar.css";
import "../menu/Menu.css";
import "./Quick.css";

/** quick.rs `State`. */
type State = {
  volume: number | null;
  muted: boolean;
  brightness: number | null;
  wifi: boolean | null;
  wifi_connected: boolean;
  /** Null while connected if Windows won't say (Location off). */
  wifi_name: string | null;
  bluetooth: boolean | null;
  flight: boolean;
  system_flight: boolean;
  flight_restore_pending: boolean;
  /** Null if Arcbar can't switch it on this Windows. */
  night_light: boolean | null;
  dark_mode: boolean;
  stay_awake: boolean;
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
/** toggles.rs `set`: the shortcuts that switch on and off. */
type Toggle = "night_light" | "dark_mode" | "stay_awake";
type Page = "main" | "wifi" | "bluetooth" | "sound";

/** An output device (sound.rs `Output`). */
type SoundOutput = { id: string; name: string; default: boolean };
/** One app in the volume mixer (sound.rs `AppVolume`). */
type AppVolume = { key: string; name: string; icon: string | null; volume: number; muted: boolean };

/** A background app in the notification area (tray.rs `TrayApp`). */
type TrayApp = { path: string; name: string; icon: string | null };

/**
 * Quick panel (click the battery), in the Today panel's style: an accent
 * eyebrow and big title (the battery), then grouped sections — Connections
 * (rows with switches; the name opens details), Sound & display (slim
 * sliders) and Shortcuts (round buttons, filled while on). Pages slide
 * sideways at a fixed height; the Wi-Fi and Bluetooth pages share the rows' look.
 */
export default function Quick() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [s, setS] = useState<State | null>(null);
  const [page, setPage] = useState<Page>("main");
  const battery = usePoll<Battery>("get_battery", 5_000);
  const root = useRef<HTMLDivElement>(null);
  /** The panel itself (inside the window's shadow room): popovers are placed in it. */
  const panel = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [mainH, setMainH] = useState<number | null>(null);
  const showNext = useRef(false);
  const open = useRef(false);
  // Whether the panel is showing: false hides it at once (closed, or about to
  // open); true plays its opening, surface and content together.
  const [shown, setShown] = useState(false);
  const [opens, setOpens] = useState(0);
  const [radioError, setRadioError] = useState("");
  const radioBusy = useRef(false);
  const requestId = useRef(0);

  // Background apps (what the bar's app tray used to show).
  const [bgApps, setBgApps] = useState<TrayApp[]>([]);
  // Right-clicked app: its Open / Quit popover, placed in panel px.
  const [bgMenu, setBgMenu] = useState<{ app: TrayApp; x: number; y: number } | null>(null);
  const [bgError, setBgError] = useState("");
  const [bgQuitting, setBgQuitting] = useState(false);
  const loadBg = () => invoke<TrayApp[]>("get_tray_apps").then(setBgApps).catch(() => {});

  const load = () => {
    const request = ++requestId.current;
    return invoke<State>("quick_state").then((state) => {
      if (request === requestId.current) setS(state);
    }).catch(() => {});
  };
  useEffect(() => {
    load();
    loadBg();
  }, []);

  usePopupEvent("quick-opened", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    open.current = true;
    setShown(false);
    setPage("main");
    setRadioError("");
    setBgMenu(null);
    setBgError("");
    // Fresh state first (briefly), so the panel opens complete and settled
    // instead of changing while it animates.
    void Promise.race([
      Promise.all([load(), loadBg()]),
      new Promise((done) => window.setTimeout(done, 250)),
    ]).then(() => {
      showNext.current = true;
      setOpens((n) => n + 1);
    });
  });

  // While open, follow changes made elsewhere (volume keys, Windows' own panel).
  useEffect(() => {
    const id = window.setInterval(() => open.current && load(), 1500);
    const onBlur = () => {
      open.current = false;
      setShown(false); // the next opening starts from closed
    };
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
    // Shown (hidden still): open it on the window's first frame.
    if (show) done.finally(() => requestAnimationFrame(() => setShown(true)));
  }, [s === null, mainH, opens, radioError]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (bgMenu) setBgMenu(null);
      else if (page !== "main") setPage("main");
      else invoke("toggle_quick");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, bgMenu]);

  // A click anywhere outside the popover closes it.
  useEffect(() => {
    if (!bgMenu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".qk-pop")) setBgMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [bgMenu]);

  const radio = async (kind: "wifi" | "bluetooth" | "all", on: boolean) => {
    if (radioBusy.current) return;
    radioBusy.current = true;
    setRadioError("");
    try {
      await invoke("set_radio", { kind, on });
    } catch (error) {
      setRadioError(String(error));
    } finally {
      await load();
      radioBusy.current = false;
    }
  };
  const toggle = async (kind: Toggle, on: boolean) => {
    requestId.current++; // a read already under way would show the old state
    setRadioError("");
    setS((p) => p && { ...p, [kind]: on });
    try {
      await invoke("set_quick_toggle", { kind, on });
    } catch (error) {
      setRadioError(String(error));
    } finally {
      await load();
    }
  };
  const system = (target: string) => invoke("open_system", { target });
  const openBg = (app: TrayApp) => invoke("tray_open", { path: app.path });
  const quitBg = async (app: TrayApp) => {
    setBgQuitting(true);
    setBgError("");
    try {
      await invoke("tray_quit", { path: app.path });
      setBgMenu(null);
    } catch (error) {
      setBgError(String(error));
    } finally {
      setBgQuitting(false);
      window.setTimeout(loadBg, 600);
    }
  };

  if (!s)
    return (
      <PanelSurface ref={root} open={false} edge={edge} className="menu quick">
        {null}
      </PanelSurface>
    );

  const vol = Math.round((s.volume ?? 0) * 100);
  const VolIcon = s.muted || vol === 0 ? I.VolumeMute : vol < 50 ? I.VolumeLow : I.Volume;
  const hasBattery = battery !== null && battery.percent !== null;

  return (
    <PanelSurface
      ref={root}
      surfaceRef={panel}
      open={shown}
      edge={edge}
      className={`menu quick quick--from-${edge}`}
      style={{ "--accent": look.accent } as React.CSSProperties}
    >
      <div className={`qk-pages is-${page}`} style={{ height: mainH ?? undefined }}>
        {/* ---------------------------------------------------- main page */}
        <section ref={mainRef} className="qk-page" aria-hidden={page !== "main"} inert={page !== "main"}>
          <div className="qk-stack">
            {/* Header, like the Today panel's date: accent eyebrow, big title. */}
            <header className="qk-head" style={{ "--i": 0 } as React.CSSProperties}>
              {hasBattery ? (
                <button className="qk-head-text" onClick={() => system("ms-settings:batterysaver")} title="Battery settings">
                  <span className="qk-eyebrow">Battery</span>
                  <span className={`qk-title${isCharged(battery) ? " is-charged" : ""}`}>
                    <BatteryIcon pct={battery.percent!} charging={battery.charging} full={isCharged(battery)} />
                    {battery.percent}%<small>{powerState(battery)}</small>
                  </span>
                </button>
              ) : (
                <span className="qk-head-text">
                  <span className="qk-eyebrow">Quick settings</span>
                  <span className="qk-title">Control</span>
                </span>
              )}
              <Button
                className="qk-icon-btn"
                title="All settings"
                aria-label="All settings"
                icon={<I.Gear size={20} />}
                onClick={() => system("ms-settings:")}
              />
            </header>

            <section className="qk-section" style={{ "--i": 1 } as React.CSSProperties}>
              <span className="qk-label">Connections</span>
              <Glass className="qk-list">
                {s.wifi !== null && (
                  <ConnRow
                    icon={s.wifi ? I.Wifi : I.WifiOff}
                    label="Wi-Fi"
                    status={s.wifi ? (s.wifi_name ?? (s.wifi_connected ? "Connected" : "Not connected")) : "Off"}
                    on={s.wifi}
                    onToggle={() => radio("wifi", !s.wifi)}
                    onOpen={() => setPage("wifi")}
                  />
                )}
                {s.bluetooth !== null && (
                  <ConnRow
                    icon={I.Bluetooth}
                    label="Bluetooth"
                    status={s.bluetooth ? "On" : "Off"}
                    on={s.bluetooth}
                    onToggle={() => radio("bluetooth", !s.bluetooth)}
                    onOpen={() => setPage("bluetooth")}
                  />
                )}
                <ConnRow
                  icon={I.Plane}
                  label="Flight mode"
                  status={s.flight_restore_pending ? "Restore pending" : s.flight ? "On" : "Off"}
                  on={s.flight}
                  onToggle={() => s.system_flight && !s.flight_restore_pending
                    ? system("ms-settings:network-airplanemode")
                    : radio("all", s.flight)}
                />
              </Glass>
            </section>

            {(s.brightness !== null || s.volume !== null) && (
              <section className="qk-section" style={{ "--i": 2 } as React.CSSProperties}>
                <span className="qk-label">Sound &amp; display</span>
                <Glass className="qk-list qk-sliders">
                  {s.brightness !== null && (
                    <Slider
                      title="Brightness"
                      icon={<I.Sun size={18} />}
                      value={s.brightness}
                      onChange={(v) => {
                        setS((p) => p && { ...p, brightness: v });
                        invoke("set_brightness", { level: v });
                      }}
                    />
                  )}
                  {s.volume !== null && (
                    <Slider
                      title="Volume"
                      icon={<VolIcon size={18} />}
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
                      onMore={() => setPage("sound")}
                      moreTitle="Sound output and volume mixer"
                    />
                  )}
                </Glass>
              </section>
            )}

            <section className="qk-section" style={{ "--i": 3 } as React.CSSProperties}>
              <span className="qk-label">Shortcuts</span>
              <div className="qk-shortcuts">
                <Shortcut
                  icon={I.Moon}
                  label="Night light"
                  on={s.night_light ?? undefined}
                  onClick={() => (s.night_light === null ? system("ms-settings:nightlight") : toggle("night_light", !s.night_light))}
                />
                <Shortcut icon={I.DarkMode} label="Dark mode" on={s.dark_mode} onClick={() => toggle("dark_mode", !s.dark_mode)} />
                <Shortcut icon={I.Coffee} label="Stay awake" on={s.stay_awake} onClick={() => toggle("stay_awake", !s.stay_awake)} />
                <Shortcut icon={I.Snip} label="Screenshot" onClick={() => system("snip")} />
                <Shortcut icon={I.Accessibility} label="Access" onClick={() => system("ms-settings:easeofaccess")} />
                <Shortcut icon={I.Cast} label="Project" onClick={() => system("project")} />
                <Shortcut icon={I.Speaker} label="Sound" onClick={() => setPage("sound")} />
                <Shortcut icon={I.Lock} label="Lock" onClick={() => system("lock")} />
              </div>
            </section>

            {bgApps.length > 0 && (
              <section className="qk-section" style={{ "--i": 4 } as React.CSSProperties}>
                <span className="qk-label">Background apps</span>
                <div className="qk-bg-apps">
                  {bgApps.map((app) => (
                    <Button
                      key={app.path}
                      className="qk-bg-app"
                      aria-label={app.name}
                      icon={<BgIcon app={app} size={22} />}
                      title={`${app.name}\nRight-click for Open and Quit`}
                      onClick={() => openBg(app)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        // Centred over the icon, kept inside the panel.
                        const box = panel.current!.getBoundingClientRect();
                        const icon = e.currentTarget.getBoundingClientRect();
                        const x = Math.min(Math.max(icon.left + icon.width / 2 - box.left, 112), box.width - 112);
                        setBgError("");
                        setBgMenu({ app, x, y: icon.top - box.top - 6 });
                      }}
                    />
                  ))}
                </div>
              </section>
            )}

            <Button
              size="sm"
              className="qk-link qk-system"
              style={{ "--i": 5 } as React.CSSProperties}
              onClick={() => invoke("system_panel", { kind: "quick" })}
            >
              Open Windows Quick Settings
            </Button>
          </div>
        </section>

        {/* ---------------------------------------------------- Wi-Fi page */}
        <section className="qk-page qk-page--wifi" aria-hidden={page !== "wifi"} inert={page !== "wifi"}>
          <WifiPage
            active={page === "wifi"}
            on={!!s.wifi}
            connected={s.wifi_connected}
            onBack={() => setPage("main")}
            onToggle={(on) => radio("wifi", on)}
            onSettings={() => system("ms-settings:network-wifi")}
            onLocation={() => system("ms-settings:privacy-location")}
            onChanged={load}
          />
        </section>

        {/* ---------------------------------------------------- Bluetooth page */}
        <section className="qk-page qk-page--bluetooth" aria-hidden={page !== "bluetooth"} inert={page !== "bluetooth"}>
          <BluetoothPage
            active={page === "bluetooth"}
            on={!!s.bluetooth}
            onBack={() => setPage("main")}
            onToggle={(on) => radio("bluetooth", on)}
            onSettings={() => system("ms-settings:bluetooth")}
          />
        </section>

        {/* ---------------------------------------------------- sound page */}
        <section className="qk-page qk-page--sound" aria-hidden={page !== "sound"} inert={page !== "sound"}>
          <SoundPage
            active={page === "sound"}
            onBack={() => setPage("main")}
            onSettings={() => system("ms-settings:apps-volume")}
            onOutputChanged={load}
          />
        </section>
      </div>
      {radioError && <div className="action-error qk-error" role="alert">{radioError}</div>}

      {/* Background app popover: Open / Quit, just above the right-clicked icon. */}
      {bgMenu && (
        <Glass className="qk-pop" role="menu" style={{ left: bgMenu.x, top: bgMenu.y }}>
          <div className="qk-pop-head">
            <BgIcon app={bgMenu.app} size={20} />
            <span>{bgMenu.app.name}</span>
          </div>
          <Button
            className="qk-pop-item"
            role="menuitem"
            icon={<I.Open size={16} />}
            onClick={() => {
              setBgMenu(null);
              openBg(bgMenu.app);
            }}
          >
            Open
          </Button>
          <Button
            className="qk-pop-item"
            role="menuitem"
            destructive
            loading={bgQuitting}
            icon={<I.Power size={16} />}
            onClick={() => quitBg(bgMenu.app)}
          >
            {bgQuitting ? "Quitting" : "Quit"}
          </Button>
          {bgError && <div className="qk-pop-error" role="alert">{bgError}</div>}
        </Glass>
      )}
    </PanelSurface>
  );
}

/* ------------------------------------------------------------------ connections */

/** One connection in the grouped list: icon tile, name and status (opens its
 *  details where there are any), and a switch. */
function ConnRow({
  icon: RowIcon,
  label,
  status,
  on,
  onToggle,
  onOpen,
}: {
  icon: Icon;
  label: string;
  status: string;
  on: boolean;
  onToggle: () => void;
  onOpen?: () => void;
}) {
  const text = (
    <>
      <span className="qk-row-name">
        {label}
        {onOpen && <I.ChevronRight size={13} />}
      </span>
      <span className="qk-row-status">{status}</span>
    </>
  );
  return (
    <div className={`qk-row qk-conn-row${on ? " is-connected" : ""}`}>
      <span className="qk-row-icon">
        <RowIcon size={17} />
      </span>
      {onOpen ? (
        <button className="qk-row-text is-link" onClick={onOpen} title={`${label} details`}>
          {text}
        </button>
      ) : (
        <span className="qk-row-text">{text}</span>
      )}
      <Switch className="qk-switch" aria-label={label} checked={on} onCheckedChange={onToggle} />
    </div>
  );
}

/* ------------------------------------------------------------------ sliders */

/** A slim slider row: icon, track with an accent fill and a knob, value.
 *  Drag or click anywhere on the track; sends at most ~16 updates a second
 *  while dragging and the final value on release. */
function Slider({
  title,
  icon,
  iconTitle,
  onIcon,
  value,
  dim,
  onChange,
  onMore,
  moreTitle,
}: {
  title: string;
  icon: React.ReactNode;
  iconTitle?: string;
  onIcon?: () => void;
  value: number;
  dim?: boolean;
  onChange: (v: number) => void;
  /** An arrow after the value that opens more (the Sound page). */
  onMore?: () => void;
  moreTitle?: string;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const last = useRef(0);
  const shown = drag ?? value;

  const send = (v: number, force = false) => {
    const now = performance.now();
    if (force || now - last.current > 60) {
      last.current = now;
      onChange(v);
    }
  };

  return (
    <div className={`qk-slider${dim ? " is-dim" : ""}${drag !== null ? " is-dragging" : ""}`}>
      {onIcon ? (
        <Button size="sm" className="qk-slider-icon is-button" title={iconTitle} aria-label={iconTitle} icon={icon} onClick={onIcon} />
      ) : (
        <span className="qk-slider-icon">{icon}</span>
      )}
      {/* Glass slider: held, its thumb lifts into a lens over the track. Sends
          at most ~16 updates a second while dragging, and the final value on
          release. */}
      <GlassSlider
        className="qk-track"
        aria-label={title}
        min={0}
        max={100}
        value={shown}
        onValueChange={(v) => {
          setDrag(v);
          send(v);
        }}
        onPointerUp={(e) => {
          send(Number(e.currentTarget.value), true);
          setDrag(null);
        }}
        onKeyUp={(e) => {
          send(Number(e.currentTarget.value), true);
          setDrag(null);
        }}
      />
      <span className="qk-slider-value">{shown}</span>
      {onMore && (
        <Button size="sm" className="qk-slider-more" title={moreTitle} aria-label={moreTitle} icon={<I.ChevronRight size={14} />} onClick={onMore} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ shortcuts */

/** A round icon button with a small label under it. With `on` it's a toggle,
 *  filled with the accent while on. */
function Shortcut({ icon: ShortcutIcon, label, on, onClick }: { icon: Icon; label: string; on?: boolean; onClick: () => void }) {
  return (
    <div className="qk-short">
      <Button
        size="lg"
        variant={on ? "filled" : "glass"}
        className={`qk-short-ball${on ? " is-on" : ""}`}
        aria-label={label}
        aria-pressed={on}
        icon={<ShortcutIcon size={20} />}
        onClick={onClick}
      />
      <span className="qk-short-label" aria-hidden onClick={onClick}>
        {label}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ Bluetooth */

const KIND_ICON: Record<BtDevice["kind"], Icon> = {
  audio: I.Headphones,
  peripheral: I.Keyboard,
  phone: I.Phone,
  computer: I.Laptop,
  other: I.Monitor,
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
    const KindIcon = KIND_ICON[d.kind];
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
          <KindIcon size={17} />
        </span>
        <span className="qk-row-text">
          <span className="qk-row-name">{d.name}</span>
          <span className="qk-row-status">
            {status}
            {d.connected && d.battery !== null && !working && (
              <span className="qk-row-batt" title="Battery">
                <BatteryIcon pct={d.battery} scale={0.62} />
                {d.battery}%
              </span>
            )}
          </span>
        </span>
        <Button
          size="sm"
          variant={d.connected || !d.can_connect ? "glass" : "filled"}
          className="qk-row-btn"
          loading={working}
          onClick={() => act(d)}
        >
          {!d.can_connect ? "Settings" : d.connected ? "Disconnect" : "Connect"}
        </Button>
      </div>
    );
  };

  return (
    <div className="qk-sub">
      {/* Header like the main page and Today: accent eyebrow, big summary. */}
      <header className="qk-head qk-sub-head">
        <Button className="qk-icon-btn qk-back" title="Back" aria-label="Back" icon={<I.ChevronLeft size={18} />} onClick={onBack} />
        <span className="qk-head-text">
          <span className="qk-eyebrow">Bluetooth</span>
          <span className="qk-title">
            {!on ? (
              <>
                Off<small>Radio is off</small>
              </>
            ) : devices === null ? (
              <>
                Searching<small>your devices…</small>
              </>
            ) : devices.length === 0 ? (
              <>
                No devices<small>nothing paired yet</small>
              </>
            ) : (
              <>
                {connected.length} connected<small>of {devices.length} paired</small>
              </>
            )}
          </span>
        </span>
        <Switch className="qk-switch qk-head-switch" aria-label="Bluetooth" checked={on} onCheckedChange={onToggle} />
      </header>

      {!on && (
        <Glass className="qk-off-card">
          <span>Turn Bluetooth on to use your headphones, mouse and other devices.</span>
          <Button variant="filled" className="qk-pill-btn" onClick={() => onToggle(true)}>
            Turn on
          </Button>
        </Glass>
      )}

      {on && devices !== null && devices.length > 0 && (
        <div className="qk-lists" key={entered}>
          {connected.length > 0 && (
            <div className="qk-group">
              <span className="qk-label">Connected</span>
              <Glass className="qk-list">{connected.map((d, i) => row(d, i))}</Glass>
            </div>
          )}
          {paired.length > 0 && (
            <div className="qk-group">
              <span className="qk-label">Paired</span>
              <Glass className="qk-list">{paired.map((d, i) => row(d, i + connected.length))}</Glass>
            </div>
          )}
        </div>
      )}

      <Button size="sm" className="qk-link qk-sub-more" onClick={onSettings}>
        More Bluetooth settings
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ background apps */

/** A background app's icon, or its first letter when it has none. */
function BgIcon({ app, size }: { app: TrayApp; size: number }) {
  return app.icon ? (
    <img src={app.icon} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span className="qk-bg-letter" style={{ width: size, height: size }}>
      {app.name.charAt(0).toUpperCase()}
    </span>
  );
}

/* ------------------------------------------------------------------ sound page */

/** Headphones look for anything worn; everything else is a speaker. */
function outputIcon(name: string): Icon {
  return /head(phone|set)|buds|earbud|airpod|earphone|hands-free/i.test(name) ? I.Headphones : I.Speaker;
}

/**
 * Like Windows' sound output panel: the output devices (pick one to make it
 * the default for everything), then a volume slider per app playing on it.
 * While open it follows changes made elsewhere (a device plugged in, an app
 * starting to play).
 */
function SoundPage({
  active,
  onBack,
  onSettings,
  onOutputChanged,
}: {
  active: boolean;
  onBack: () => void;
  onSettings: () => void;
  onOutputChanged: () => void;
}) {
  const [outputs, setOutputs] = useState<SoundOutput[] | null>(null);
  const [apps, setApps] = useState<AppVolume[]>([]);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [entered, setEntered] = useState(0);

  const loadOutputs = () => invoke<SoundOutput[]>("sound_outputs").then(setOutputs).catch(() => setOutputs([]));
  const loadApps = () => invoke<AppVolume[]>("sound_mixer").then(setApps).catch(() => {});

  useEffect(() => {
    if (!active) return;
    setError("");
    setEntered((n) => n + 1);
    loadOutputs();
    loadApps();
    const id = window.setInterval(() => {
      loadOutputs();
      loadApps();
    }, 2000);
    return () => window.clearInterval(id);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (o: SoundOutput) => {
    if (o.default || switching) return;
    setSwitching(o.id);
    setError("");
    // Show the choice at once; the real state follows.
    setOutputs((list) => list && list.map((x) => ({ ...x, default: x.id === o.id })));
    try {
      await invoke("set_sound_output", { id: o.id });
    } catch (e) {
      setError(String(e));
    } finally {
      setSwitching(null);
      loadOutputs();
      loadApps(); // the mixer belongs to the new device
      onOutputChanged(); // the main page's volume is the new device's
    }
  };

  const setApp = (key: string, patch: Partial<AppVolume>) =>
    setApps((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)));

  const current = outputs?.find((o) => o.default);

  return (
    <div className="qk-sub qk-sound">
      <header className="qk-head qk-sub-head">
        <Button className="qk-icon-btn qk-back" title="Back" aria-label="Back" icon={<I.ChevronLeft size={18} />} onClick={onBack} />
        <span className="qk-head-text">
          <span className="qk-eyebrow">Sound</span>
          <span className="qk-title qk-sound-title">
            Output<small>{current?.name ?? (outputs === null ? "Looking…" : "No output device")}</small>
          </span>
        </span>
      </header>

      <div className="qk-lists" key={entered}>
        {outputs !== null && outputs.length > 0 && (
          <div className="qk-group">
            <span className="qk-label">Output device</span>
            <Glass className="qk-list">
              {outputs.map((o, i) => {
                const OutIcon = outputIcon(o.name);
                return (
                  <button
                    key={o.id}
                    className={`qk-row qk-sound-out${o.default ? " is-connected" : ""}`}
                    style={{ "--i": i } as React.CSSProperties}
                    onClick={() => pick(o)}
                    disabled={switching !== null}
                    aria-pressed={o.default}
                  >
                    <span className="qk-row-icon">
                      <OutIcon size={17} />
                    </span>
                    <span className="qk-row-text">
                      <span className="qk-row-name">{o.name}</span>
                      {o.default && <span className="qk-row-status">Playing here</span>}
                    </span>
                    {switching === o.id && <Spinner size="sm" aria-label="Switching" />}
                  </button>
                );
              })}
            </Glass>
          </div>
        )}

        <div className="qk-group">
          <span className="qk-label">Volume mixer</span>
          {apps.length === 0 ? (
            <Glass className="qk-sound-empty">No apps are playing sound</Glass>
          ) : (
            <Glass className="qk-list qk-sliders">
              {apps.map((a) => (
                <Slider
                  key={a.key}
                  title={`${a.name} volume`}
                  icon={
                    a.icon ? (
                      <img src={a.icon} alt="" width={18} height={18} draggable={false} />
                    ) : (
                      <I.Speaker size={18} />
                    )
                  }
                  iconTitle={`${a.muted ? "Unmute" : "Mute"} ${a.name}`}
                  onIcon={() => {
                    setApp(a.key, { muted: !a.muted });
                    invoke("set_app_mute", { key: a.key, muted: !a.muted });
                  }}
                  value={a.muted ? 0 : Math.round(a.volume * 100)}
                  dim={a.muted}
                  onChange={(v) => {
                    setApp(a.key, { volume: v / 100, muted: v === 0 ? a.muted : false });
                    invoke("set_app_volume", { key: a.key, level: v / 100 });
                  }}
                />
              ))}
            </Glass>
          )}
        </div>
      </div>

      {error && <div className="action-error" role="alert">{error}</div>}
      <Button size="sm" className="qk-link qk-sub-more" onClick={onSettings}>
        More volume settings
      </Button>
    </div>
  );
}
