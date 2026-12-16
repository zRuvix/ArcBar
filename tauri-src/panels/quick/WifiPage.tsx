import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass, Input, Switch } from "glisse";
import { I } from "../../shared/icons";

/** wifi.rs `Network`. */
type Network = {
  id: string;
  name: string;
  signal: number;
  secured: boolean;
  saved: boolean;
  connected: boolean;
  can_connect: boolean;
};
/** wifi.rs `Networks`. */
type Networks = { blocked: boolean; networks: Network[] };

/** How often the page reads the list, and every how many reads it also asks
 *  Windows to look for new networks (a scan takes a few seconds). */
const READ_MS = 2500;
const SCAN_EVERY = 5;

/**
 * Wi-Fi's page, laid out like Bluetooth's: the networks in range, joined or
 * left from here. A new secured network opens a password field under its
 * name. Windows only lists networks with Location on, so with it off the page
 * says so and leads to the setting.
 */
export function WifiPage({
  active,
  on,
  connected,
  onBack,
  onToggle,
  onSettings,
  onLocation,
  onChanged,
}: {
  active: boolean;
  on: boolean;
  /** Wi-Fi is connected, even if Windows won't say to what. */
  connected: boolean;
  onBack: () => void;
  onToggle: (on: boolean) => void;
  onSettings: () => void;
  onLocation: () => void;
  /** Joined or left a network. */
  onChanged: () => void;
}) {
  const [data, setData] = useState<Networks | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  /** The network whose password is being asked for. */
  const [asking, setAsking] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [entered, setEntered] = useState(0); // replays the cards' slide-in on every visit
  const visit = useRef(0);

  const load = (scan = false) => {
    const from = visit.current;
    return invoke<Networks>("wifi_networks", { scan })
      .then((next) => from === visit.current && setData(next))
      .catch(() => {});
  };

  useEffect(() => {
    visit.current++;
    setAsking(null);
    setPassword("");
    setFailed(null);
    setData(null);
    if (!active || !on) return;
    setEntered((n) => n + 1);
    void load(true);
    let reads = 0;
    const id = window.setInterval(() => void load(++reads % SCAN_EVERY === 0), READ_MS);
    return () => window.clearInterval(id);
  }, [active, on]); // eslint-disable-line react-hooks/exhaustive-deps

  const ask = (id: string | null) => {
    setAsking(id);
    setPassword("");
  };

  const run = async (n: Network, work: () => Promise<unknown>) => {
    const from = visit.current;
    setBusy(n.id);
    setFailed(null);
    try {
      await work();
      if (from === visit.current) ask(null);
    } catch (error) {
      if (from === visit.current) {
        setFailed({ id: n.id, text: String(error) });
        // A saved password that stopped working: ask for the new one.
        if (n.secured && n.can_connect && !n.connected) setAsking(n.id);
      }
    } finally {
      await load();
      setBusy(null);
      onChanged();
    }
  };

  const act = (n: Network) => {
    if (n.connected) return void run(n, () => invoke("wifi_disconnect"));
    if (!n.can_connect) return onSettings();
    if (n.secured && !n.saved) {
      setFailed(null);
      return ask(n.id);
    }
    void run(n, () => invoke("wifi_connect", { id: n.id, password: null }));
  };

  const networks = data?.networks ?? [];
  const current = networks.find((n) => n.connected);
  const groups = [
    { label: "Connected", rows: networks.filter((n) => n.connected) },
    { label: "Saved", rows: networks.filter((n) => !n.connected && n.saved) },
    { label: "Available", rows: networks.filter((n) => !n.connected && !n.saved) },
  ].filter((g) => g.rows.length > 0);

  const row = (n: Network, i: number) => {
    const working = busy === n.id;
    const problem = failed?.id === n.id ? failed.text : null;
    const open = asking === n.id;
    const status = working
      ? n.connected
        ? "Disconnecting…"
        : "Connecting…"
      : n.connected
        ? "Connected"
        : n.secured
          ? "Secured"
          : "Open";
    return (
      <div key={n.id} className="qk-net">
        <div className={`qk-row${n.connected ? " is-connected" : ""}`} style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
          <span className="qk-row-icon" title={`Signal ${n.signal}%`}>
            <I.Wifi size={17} style={{ opacity: 0.4 + (0.6 * n.signal) / 100 }} />
          </span>
          <span className="qk-row-text">
            <span className="qk-row-name" title={n.name}>{n.name}</span>
            <span className="qk-row-status">
              {n.secured && <I.Lock size={11} />}
              {status}
              <span className="qk-row-batt">{n.signal}%</span>
            </span>
          </span>
          {!open && (
            <Button
              size="sm"
              variant={n.connected || !n.can_connect ? "glass" : "filled"}
              className="qk-row-btn"
              loading={working}
              disabled={busy !== null && !working}
              onClick={() => act(n)}
            >
              {n.connected ? "Disconnect" : n.can_connect ? "Connect" : "Settings"}
            </Button>
          )}
        </div>
        {open && (
          <form
            className="qk-net-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (password && busy === null) void run(n, () => invoke("wifi_connect", { id: n.id, password }));
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation(); // Escape here closes the field, not the page
              ask(null);
            }}
          >
            <Input
              type="password"
              autoFocus
              autoComplete="off"
              aria-label={`Password for ${n.name}`}
              placeholder="Password"
              value={password}
              onValueChange={setPassword}
            />
            <div className="qk-net-actions">
              <Button size="sm" onClick={() => ask(null)} disabled={working}>Cancel</Button>
              <Button size="sm" variant="filled" type="submit" loading={working} disabled={!password}>Join</Button>
            </div>
          </form>
        )}
        {problem && !working && <p className="qk-net-problem" role="alert">{problem}</p>}
      </div>
    );
  };

  let shown = 0;
  return (
    <div className="qk-sub">
      <header className="qk-head qk-sub-head">
        <Button className="qk-icon-btn qk-back" title="Back" aria-label="Back" icon={<I.ChevronLeft size={18} />} onClick={onBack} />
        <span className="qk-head-text">
          <span className="qk-eyebrow">Wi-Fi</span>
          <span className="qk-title qk-sound-title">
            {!on ? (
              <>Off<small>Radio is off</small></>
            ) : data === null ? (
              <>Searching<small>for networks…</small></>
            ) : connected || current ? (
              <>Connected<small>{current?.name}</small></>
            ) : (
              <>Not connected{!data.blocked && <small>{networks.length} in range</small>}</>
            )}
          </span>
        </span>
        <Switch className="qk-switch qk-head-switch" aria-label="Wi-Fi" checked={on} onCheckedChange={onToggle} />
      </header>

      {!on && (
        <Glass className="qk-off-card">
          <span>Turn Wi-Fi on to see the networks around you.</span>
          <Button variant="filled" className="qk-pill-btn" onClick={() => onToggle(true)}>Turn on</Button>
        </Glass>
      )}

      {on && data?.blocked && (
        <Glass className="qk-off-card">
          <span>
            Windows hides nearby networks while Location is off. Turn on Location services, and let desktop apps use your location, to see them here.
          </span>
          <Button variant="filled" className="qk-pill-btn" onClick={onLocation}>Open Location settings</Button>
        </Glass>
      )}

      {on && data !== null && !data.blocked && networks.length === 0 && (
        <Glass className="qk-off-card"><span>Looking for networks. This can take a few seconds.</span></Glass>
      )}

      {on && groups.length > 0 && (
        <div className="qk-lists" key={entered}>
          {groups.map((g) => (
            <div className="qk-group" key={g.label}>
              <span className="qk-label">{g.label}</span>
              <Glass className="qk-list">{g.rows.map((n) => row(n, shown++))}</Glass>
            </div>
          ))}
        </div>
      )}

      <Button size="sm" className="qk-link qk-sub-more" onClick={onSettings}>
        More Wi-Fi settings
      </Button>
    </div>
  );
}
