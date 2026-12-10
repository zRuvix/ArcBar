import { useEffect, useRef, useState } from "react";
import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { applyCustomTheme } from "./theme";
import { listen } from "@tauri-apps/api/event";

export type Edge = "top" | "bottom";
/** `percent` is null when there is no battery. */
/** `charging`: taking charge now. `plugged`: charger in, maybe not charging
 *  (held near full, battery care). Both false on desktops (`percent` null). */
export type Battery = { percent: number | null; charging: boolean; plugged: boolean };

/** Full and on the charger: shown green, "Charged". */
export function isCharged(b: Battery) {
  return (b.plugged || b.charging) && (b.percent ?? 0) >= 100;
}

/** "Charged", "Charging", "Plugged in" or "On battery". */
export function powerState(b: Battery) {
  return isCharged(b) ? "Charged" : b.charging ? "Charging" : b.plugged ? "Plugged in" : "On battery";
}
/** A taskbar entry: pinned (running or not) or a running app. */
export type RunningApp = {
  key: string;
  path: string;
  name: string;
  /** Empty = pinned, not running. */
  windows: number[];
  active: boolean;
  pinned: boolean;
  pinnable: boolean;
  /** AppUserModelID: how notifications name this app. */
  aumid: string | null;
  /** Unread mentions and DMs (Discord), shown as a red badge with the count. */
  mentions: number | null;
};

/** Call a Rust command now and every `ms`. Pass `null` as cmd to skip.
 *  Changing `refresh` fetches again right away. */
export function usePoll<T>(cmd: string | null, ms: number, refresh = 0, args?: InvokeArgs) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    if (!cmd) return;
    let alive = true;
    // Only re-render when the answer actually changed.
    let last = "";
    const tick = () =>
      invoke<T>(cmd, args)
        .then((d) => {
          const key = JSON.stringify(d);
          if (!alive || key === last) return;
          last = key;
          setData(d);
        })
        .catch(() => {});
    tick();
    const id = setInterval(tick, ms);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [cmd, ms, refresh, args]);
  return data;
}

/** Subscribe to a backend event for the component's lifetime. */
export function useEvent<T>(name: string, cb: (payload: T) => void) {
  useBackendEvent(name, cb, false);
}

/** Release the queued first open after its listener is registered. */
export function usePopupEvent<T>(name: string, cb: (payload: T) => void) {
  useBackendEvent(name, cb, true);
}

function useBackendEvent<T>(name: string, cb: (payload: T) => void, popup: boolean) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    let active = true;
    const un = listen<T>(name, (e) => {
      if (active) ref.current(e.payload);
    }).then((unlisten) => {
      if (active && popup) void invoke("popup_ready").catch(() => {});
      return unlisten;
    }).catch(() => () => {});
    return () => {
      active = false;
      // Unlistening can fail once the window is going away: nothing to undo then.
      un.then((f) => f()).catch(() => {});
    };
  }, [name, popup]);
}

/** The current time, updated exactly when the minute changes (nothing here
 *  shows seconds, so ticking every second would only repaint for nothing). */
export function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let id: number;
    const schedule = () => {
      const ms = 60_000 - (Date.now() % 60_000) + 20;
      id = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, ms);
    };
    schedule();
    // Waking from sleep: catch up at once.
    const onVisible = () => setNow(new Date());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return now;
}

export function useEdge() {
  const [edge, setEdge] = useState<Edge>("top");
  useEffect(() => {
    invoke<Edge>("get_edge").then(setEdge).catch(() => {});
  }, []);
  useEvent<Edge>("edge-changed", setEdge);
  const toggle = () =>
    invoke("set_edge", { edge: edge === "top" ? "bottom" : "top" }).catch(() => {});
  return { edge, toggle };
}

export type DockStyle = "liquid" | "black" | "frost" | "tinted" | "ocean" | "aurora" | "ember" | "custom";
/** Your own theme (style "custom"): settings/mod.rs `CustomTheme`. */
export type CustomTheme = {
  kind: "solid" | "gradient";
  /** The solid colour, or where the gradient starts ("#rrggbb"). */
  from: string;
  /** Where the gradient ends. */
  to: string;
  /** Which way the gradient runs, in degrees (90: left to right). */
  angle: number;
  /** How strongly the colour tints the glass, 20–100 %. */
  opacity: number;
};
export type AppSpacing = "normal" | "compact";
export type Appearance = {
  style: DockStyle;
  accent: string;
  app_tiles: boolean;
  own_panel: boolean;
  own_quick: boolean;
  /** Notifications pop up as Arcbar's toasts (Windows' banners off). */
  own_toasts: boolean;
  app_spacing: AppSpacing;
  /** Pixels between app icons (0–20); settings/store.rs fills it in. */
  app_gap: number;
  /** The Start button's artwork (bar/StartIcons.tsx). */
  start_icon: string;
  /** Widgets and their panels show the wallpaper behind them (plain glass when off). */
  widget_wallpaper: boolean;
  /** Live glass: the bar's glass bends what's really behind it, apps included
   *  (system/backdrop.rs); the bar is then left out of screen captures. */
  live_glass: boolean;
  custom_theme: CustomTheme;
  /** "Using Arcbar" on your Discord profile (system/discord_rpc.rs). */
  discord_presence: boolean;
};
export const DEFAULT_APPEARANCE: Appearance = {
  style: "liquid",
  accent: "#0a84ff",
  app_tiles: true,
  own_panel: true,
  own_quick: true,
  own_toasts: false,
  app_spacing: "normal",
  app_gap: 8,
  start_icon: "classic",
  widget_wallpaper: true,
  live_glass: true,
  custom_theme: { kind: "gradient", from: "#5e5ce6", to: "#ff375f", angle: 110, opacity: 70 },
  discord_presence: false,
};

/** Dock style, accent and icon tiles, synced across windows. */
export function useAppearance() {
  const [look, setLook] = useState<Appearance>(DEFAULT_APPEARANCE);
  useEffect(() => {
    invoke<Appearance>("get_appearance").then(setLook).catch(() => {});
  }, []);
  useEvent<Appearance>("appearance-changed", setLook);
  // Every window draws the bar's theme, your own one included (themes.css).
  useEffect(() => applyCustomTheme(look.custom_theme), [look.custom_theme]);
  // The theme's name, for things drawn outside any themed panel (tooltips).
  useEffect(() => {
    document.documentElement.dataset.barStyle = look.style;
  }, [look.style]);
  const save = (patch: Partial<Appearance>) => invoke("set_appearance", { patch });
  return [look, save] as const;
}

/** `size`: the bar's height in px (56–104; 80 is the default). */
export type Dock = { edge: Edge; hide_taskbar: boolean; size: number };

export function useDock() {
  const [dock, setDock] = useState<Dock>({ edge: "top", hide_taskbar: true, size: 80 });
  const refresh = () => invoke<Dock>("get_dock").then(setDock).catch(() => {});
  useEffect(() => {
    refresh();
  }, []);
  useEvent("dock-changed", refresh);
  return dock;
}

/** Real app icons by path. `undefined` = still loading, `null` = the app has
 *  none. Failed or empty answers are retried a few times before giving up. */
export function useIcons(apps: RunningApp[] | null) {
  const [icons, setIcons] = useState<Record<string, string | null>>({});
  const tries = useRef(new Map<string, number>());
  const pending = useRef(new Set<string>());
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    apps?.forEach(({ path }) => {
      let again = false;
      if (icons[path] || pending.current.has(path)) return;
      const n = tries.current.get(path) ?? 0;
      if (n >= 5) return;
      tries.current.set(path, n + 1);
      pending.current.add(path);
      invoke<string | null>("get_icon", { path })
        .then((url) => {
          if (url) setIcons((m) => ({ ...m, [path]: url }));
          else if (n + 1 >= 5) setIcons((m) => ({ ...m, [path]: null }));
          else again = true;
        })
        .catch(() => {
          again = true;
        })
        .finally(() => {
          pending.current.delete(path);
          if (again) window.setTimeout(() => setRetry((r) => r + 1), 1500);
        });
    });
  }, [apps, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  return icons;
}

/**
 * Each app's colour, picked from its icon: the dominant vivid hue (a circular
 * mean of hues, weighted by how saturated and mid-bright each pixel is), made
 * bright enough to read on the glass. Monochrome icons (black/white/grey)
 * get a soft white. Keyed by path, computed once per icon.
 */
export function useIconColors(icons: Record<string, string | null>) {
  const [colors, setColors] = useState<Record<string, string>>({});
  const done = useRef(new Set<string>());
  useEffect(() => {
    Object.entries(icons).forEach(([path, url]) => {
      if (!url || done.current.has(path)) return;
      done.current.add(path);
      iconColor(url).then((c) => setColors((m) => ({ ...m, [path]: c })));
    });
  }, [icons]);
  return colors;
}

const MONO = "rgba(255, 255, 255, 0.9)";

function iconColor(url: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const n = 24;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = n;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return resolve(MONO);
      ctx.drawImage(img, 0, 0, n, n);
      const px = ctx.getImageData(0, 0, n, n).data;
      let x = 0, y = 0, wSum = 0, sSum = 0, lSum = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 160) continue;
        const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
        const w = s * (1 - Math.abs(l - 0.5) * 2); // vivid, not near black/white
        if (w <= 0.05) continue;
        x += Math.cos(h * 2 * Math.PI) * w;
        y += Math.sin(h * 2 * Math.PI) * w;
        wSum += w;
        sSum += s * w;
        lSum += l * w;
      }
      if (wSum < 4) return resolve(MONO); // too little colour: a monochrome icon
      const hue = ((Math.atan2(y, x) / (2 * Math.PI)) * 360 + 360) % 360;
      const sat = Math.min(95, Math.max(60, (sSum / wSum) * 100));
      const lig = Math.min(68, Math.max(56, (lSum / wSum) * 100));
      resolve(`hsl(${hue.toFixed(0)} ${sat.toFixed(0)}% ${lig.toFixed(0)}%)`);
    };
    img.onerror = () => resolve(MONO);
    img.src = url;
  });
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

/** Your own Start icon (a PNG data URL), or null when there's none. */
export function useCustomStartIcon() {
  const [url, setUrl] = useState<string | null>(null);
  const load = () => invoke<string | null>("get_custom_start_icon").then(setUrl).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  useEvent("start-icon-changed", load);
  return url;
}
