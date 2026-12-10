import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * Live glass (Settings › Appearance): pictures of what's really behind the
 * bar, apps included, from system/backdrop.rs. The glass bends them in place
 * of the wallpaper (components/LiquidGlass.tsx), and the widgets' cut-outs
 * show them (Bar.tsx).
 *
 * Pictures come only when what's behind the bar changes, up to 30 a second.
 * They're handed to whoever draws them directly, not through React state, so
 * a video playing behind the bar never re-renders the bar.
 */

/** A rectangle on screen, in physical pixels. */
export type Area = { x: number; y: number; w: number; h: number };
/** What's behind the bar: `url` (a decoded image) shows `area` of the screen.
 *  `origin` is the window's top-left on screen and `dpr` its pixel ratio, so a
 *  sink can place the picture in CSS pixels. */
export type LivePicture = { url: string; area: Area; origin: { x: number; y: number }; dpr: number };
type Sink = (picture: LivePicture | null) => void;

let current: LivePicture | null = null;
const sinks = new Set<Sink>();
let watching = false;
let origin = { x: 0, y: 0 };
let dpr = 1;
let unlisten: Promise<UnlistenFn> | null = null;
let pulling = false;
let pullAgain = false;
/** Bumped by each watch and stop: a watch answered after another call is stale. */
let generation = 0;
/** A watch was sent since the last stop. */
let asked = false;
// Watch and stop reach the backend one after another, in the order asked
// (a quick remount sends stop then watch, and they mustn't cross).
let queue: Promise<unknown> = Promise.resolve();
const inOrder = <T>(send: () => Promise<T>): Promise<T> => {
  const next = queue.then(send, send);
  queue = next.catch(() => {});
  return next;
};

function publish(next: LivePicture | null) {
  const old = current;
  current = next;
  sinks.forEach((sink) => sink(next));
  // The new picture is decoded and on screen before the old one goes.
  if (old && old.url !== next?.url) window.setTimeout(() => URL.revokeObjectURL(old.url), 1000);
}

/** Fetch the latest picture; pictures that arrive meanwhile fold into one more fetch. */
async function pull() {
  if (pulling) {
    pullAgain = true;
    return;
  }
  pulling = true;
  try {
    const data = await invoke<ArrayBuffer | null>("backdrop_frame");
    if (!watching || !data || data.byteLength <= 16 + 54) return;
    const head = new DataView(data, 0, 16);
    const area = {
      x: head.getInt32(0, true),
      y: head.getInt32(4, true),
      w: head.getInt32(8, true),
      h: head.getInt32(12, true),
    };
    const url = URL.createObjectURL(new Blob([data.slice(16)], { type: "image/bmp" }));
    const img = new Image();
    img.src = url;
    // Decoded before it's shown, so swapping pictures never flashes.
    await img.decode();
    if (!watching) return URL.revokeObjectURL(url);
    publish({ url, area, origin, dpr });
  } catch {
    /* a frame that failed to arrive or decode: the next one will do */
  } finally {
    pulling = false;
    if (pullAgain) {
      pullAgain = false;
      void pull();
    }
  }
}

/**
 * Follow what's behind `area` (the glass's backdrop, physical screen pixels).
 * `windowOrigin` is the window's top-left on screen, `ratio` its pixel ratio.
 * Calling it again moves the watch. Resolves true when following, false if
 * live glass can't run here (keep the wallpaper), or null if a later
 * `watchLive` or `stopLive` took over before the backend answered.
 */
export async function watchLive(area: Area, windowOrigin: { x: number; y: number }, ratio: number): Promise<boolean | null> {
  const mine = ++generation;
  asked = true;
  const ok = await inOrder(() => invoke<boolean | null>("backdrop_watch", area)).catch(() => false);
  if (mine !== generation) return null;
  if (!ok) {
    stopLive();
    return false;
  }
  origin = windowOrigin;
  dpr = ratio;
  if (!watching) {
    watching = true;
    unlisten = listen("backdrop-frame", () => void pull());
  }
  return true;
}

/** Stop following: the bar shows in screen captures again. */
export function stopLive() {
  generation++;
  watching = false;
  unlisten?.then((stop) => stop()).catch(() => {});
  unlisten = null;
  // Also when a watch is still on its way: the stop queues behind it.
  if (asked) void inOrder(() => invoke("backdrop_stop")).catch(() => {});
  asked = false;
  if (current) publish(null);
}

/** Be handed each picture (and null when live glass stops), starting with the current one. */
export function onLivePicture(sink: Sink): () => void {
  sinks.add(sink);
  sink(current);
  return () => void sinks.delete(sink);
}
