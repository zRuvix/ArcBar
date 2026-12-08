import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";

export type WallpaperFit = "fill" | "fit" | "stretch" | "center" | "tile" | "span";
export type Wallpaper = { url: string; width: number; height: number; fit: WallpaperFit };
type WallpaperState = { wall: Wallpaper | null; settled: boolean };

/** The desktop wallpaper, refetched when it
 *  changes. `null` for a solid-colour background, while a live wallpaper
 *  plays (the glass is then plainly see-through), or outside Tauri. */
export function useWallpaper(): Wallpaper | null {
  return useWallpaperState().wall;
}

// One copy of the wallpaper per window, however many glasses and widgets
// show it: the image is several MB, so it's fetched and decoded once and
// shared. The check runs while anything in the window is using it.
let current: WallpaperState = { wall: null, settled: false };
const listeners = new Set<(state: WallpaperState) => void>();
let timer = 0;
let lastKey: string | null = null;
let looking = false;

function publish(next: WallpaperState) {
  current = next;
  listeners.forEach((listener) => listener(current));
}

async function look() {
  if (looking) return;
  looking = true;
  try {
    const info = await invoke<{ key: string; fit: WallpaperFit }>("wallpaper_info");
    if (info.key === lastKey) return;
    lastKey = info.key;
    const url = info.key ? await invoke<string | null>("wallpaper_image") : null;
    if (!url) return replace(null);
    // A blob URL keeps the multi-MB data URL out of inline styles.
    const blobUrl = URL.createObjectURL(await (await fetch(url)).blob());
    const img = new Image();
    img.src = blobUrl;
    await img.decode();
    replace({ url: blobUrl, width: img.naturalWidth, height: img.naturalHeight, fit: info.fit });
  } catch {
    /* not in Tauri, or unreadable: keep the plain tint */
  } finally {
    looking = false;
    if (!current.settled) publish({ ...current, settled: true });
  }
}

function replace(wall: Wallpaper | null) {
  const old = current.wall;
  publish({ wall, settled: true });
  if (old && old.url !== wall?.url) URL.revokeObjectURL(old.url);
}

/** `useWallpaper`, plus `settled`: true once the first look has finished
 *  (found a wallpaper, found none, or failed), so a caller can tell "no
 *  wallpaper" from "not loaded yet". */
export function useWallpaperState(): WallpaperState {
  const [state, setState] = useState(current);
  useEffect(() => {
    listeners.add(setState);
    setState(current);
    if (listeners.size === 1) {
      void look();
      // Cheap check; often enough to follow a live wallpaper starting or stopping.
      timer = window.setInterval(() => void look(), 4000);
    }
    return () => {
      listeners.delete(setState);
      if (!listeners.size) window.clearInterval(timer);
    };
  }, []);
  return state;
}

/**
 * CSS variables that paint the wallpaper behind elements exactly where the
 * desktop draws it, for `background-attachment: fixed` (fixed to this
 * window, so each element shows its own slice of the desktop):
 * `--wall-image`, `--wall-size`, `--wall-pos` (also as `--wall-x` and
 * `--wall-y`), `--wall-repeat`.
 * `undefined` while off, or with no wallpaper to show.
 */
export function useWallpaperBackdrop(on: boolean): CSSProperties | undefined {
  const { wall } = useWallpaperState();
  const [vars, setVars] = useState<CSSProperties>();
  useEffect(() => {
    if (!on || !wall) {
      setVars(undefined);
      return;
    }
    let alive = true;
    const win = getCurrentWindow();
    const place = async () => {
      try {
        const [pos, mon] = await Promise.all([win.innerPosition(), primaryMonitor()]);
        if (!alive || !mon) return;
        const r = wallpaperRect(wall, { x: mon.position.x, y: mon.position.y, w: mon.size.width, h: mon.size.height });
        // CSS px per device px, page zoom included (the bar's size zooms it).
        const dpr = window.devicePixelRatio || 1;
        setVars({
          "--wall-image": `url(${wall.url})`,
          "--wall-size": `${r.w / dpr}px ${r.h / dpr}px`,
          "--wall-pos": `${(r.x - pos.x) / dpr}px ${(r.y - pos.y) / dpr}px`,
          "--wall-x": `${(r.x - pos.x) / dpr}px`,
          "--wall-y": `${(r.y - pos.y) / dpr}px`,
          "--wall-repeat": r.repeat ? "repeat" : "no-repeat",
        } as CSSProperties);
      } catch {
        if (alive) setVars(undefined);
      }
    };
    void place();
    // Moving or resizing the window, a new display scale, or a new page zoom.
    const unlisten = [win.onMoved(place), win.onResized(place), win.onScaleChanged(place)];
    window.addEventListener("resize", place);
    return () => {
      alive = false;
      window.removeEventListener("resize", place);
      unlisten.forEach((p) => p.then((f) => f()).catch(() => {}));
    };
  }, [on, wall]);
  return vars;
}

/** Where Windows draws the image, in physical screen pixels, for a monitor. */
export function wallpaperRect(
  wall: Wallpaper,
  mon: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number; repeat: boolean } {
  let w = wall.width;
  let h = wall.height;
  switch (wall.fit) {
    case "stretch":
      w = mon.w;
      h = mon.h;
      break;
    case "fit": {
      const s = Math.min(mon.w / w, mon.h / h);
      w *= s;
      h *= s;
      break;
    }
    case "center":
    case "tile":
      break;
    default: {
      // fill (and span, approximated on the bar's monitor)
      const s = Math.max(mon.w / w, mon.h / h);
      w *= s;
      h *= s;
    }
  }
  if (wall.fit === "tile") return { x: mon.x, y: mon.y, w, h, repeat: true };
  return { x: mon.x + (mon.w - w) / 2, y: mon.y + (mon.h - h) / 2, w, h, repeat: false };
}
