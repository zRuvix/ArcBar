import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type WallpaperFit = "fill" | "fit" | "stretch" | "center" | "tile" | "span";
export type Wallpaper = { url: string; width: number; height: number; fit: WallpaperFit };

/** The desktop wallpaper, refetched when it
 *  changes. `null` for a solid-colour background, while a live wallpaper
 *  plays (the glass is then plainly see-through), or outside Tauri. */
export function useWallpaper(): Wallpaper | null {
  return useWallpaperState().wall;
}

/** `useWallpaper`, plus `settled`: true once the first look has finished
 *  (found a wallpaper, found none, or failed), so a caller can tell "no
 *  wallpaper" from "not loaded yet". */
export function useWallpaperState(): { wall: Wallpaper | null; settled: boolean } {
  const [wall, setWall] = useState<Wallpaper | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let alive = true;
    let lastKey: string | null = null;
    const tick = async () => {
      try {
        await look();
      } finally {
        if (alive) setSettled(true);
      }
    };
    const look = async () => {
      try {
        const info = await invoke<{ key: string; fit: WallpaperFit }>("wallpaper_info");
        if (info.key === lastKey) return;
        lastKey = info.key;
        if (!info.key) return alive && setWall(null);
        const url = await invoke<string | null>("wallpaper_image");
        if (!url) return alive && setWall(null);
        // A blob URL keeps the multi-MB data URL out of inline styles.
        const blobUrl = URL.createObjectURL(await (await fetch(url)).blob());
        const img = new Image();
        img.src = blobUrl;
        await img.decode();
        if (!alive) return URL.revokeObjectURL(blobUrl);
        setWall((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { url: blobUrl, width: img.naturalWidth, height: img.naturalHeight, fit: info.fit };
        });
      } catch {
        /* not in Tauri, or unreadable: keep the plain tint */
      }
    };
    tick();
    // Cheap check; often enough to follow a live wallpaper starting or stopping.
    const id = window.setInterval(tick, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return { wall, settled };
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
