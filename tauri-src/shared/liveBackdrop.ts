import { Channel, invoke } from "@tauri-apps/api/core";

/**
 * Live glass (Settings › Appearance): pictures of what's really behind the
 * bar, apps included, from system/backdrop.rs. The glass draws them into its
 * backdrop as they come (components/LiquidGlass.tsx), and the widgets'
 * cut-outs show them (Bar.tsx).
 *
 * Pictures come only when what's behind the bar changes, up to 60 a second,
 * pushed down a channel as raw pixels the moment they're read: no image to
 * encode or decode, no second request. They're handed to whoever draws them
 * directly, not through React state, so a video playing behind the bar never
 * re-renders the bar.
 */

/** A rectangle on screen, in physical pixels. */
export type Area = { x: number; y: number; w: number; h: number };
/** What's behind the bar: `pixels` (RGBA, opaque, rows tight) show `area` of
 *  the screen. `origin` is the window's top-left on screen and `dpr` its pixel
 *  ratio, so a sink can place the picture in CSS pixels. */
export type LivePicture = { pixels: Uint8ClampedArray<ArrayBuffer>; area: Area; origin: { x: number; y: number }; dpr: number };
type Sink = (picture: LivePicture | null) => void;

let current: LivePicture | null = null;
const sinks = new Set<Sink>();
let watching = false;
let origin = { x: 0, y: 0 };
let dpr = 1;
/** The channel pictures arrive on: a new one for each watch call, since the
 *  backend's end of a channel numbers its messages afresh, and closes the
 *  page's end when it's replaced. Only the newest is listened to. */
let frames: Channel<ArrayBuffer> | null = null;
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
  current = next;
  sinks.forEach((sink) => sink(next));
}

/** One picture off the channel: its area, then its pixels. */
function arrived(data: ArrayBuffer) {
  if (!watching || !(data instanceof ArrayBuffer) || data.byteLength < 16) return;
  const head = new DataView(data, 0, 16);
  const area = { x: head.getInt32(0, true), y: head.getInt32(4, true), w: head.getInt32(8, true), h: head.getInt32(12, true) };
  if (area.w <= 0 || area.h <= 0 || data.byteLength !== 16 + area.w * area.h * 4) return;
  // The screen's BGRA, with an undefined alpha byte, to opaque RGBA: one
  // pixel at a time as a 32-bit word (B G R A → R G B 255), in place.
  const words = new Uint32Array(data, 16, area.w * area.h);
  for (let i = 0; i < words.length; i++) {
    const v = words[i];
    words[i] = (v & 0x0000ff00) | ((v >>> 16) & 0xff) | ((v & 0xff) << 16) | 0xff000000;
  }
  publish({ pixels: new Uint8ClampedArray(data, 16, area.w * area.h * 4), area, origin, dpr });
  // Drawn: ask for the next once this frame is on its way to the screen, so
  // pictures never pile up faster than the page can show them.
  requestAnimationFrame(() => void invoke("backdrop_ack").catch(() => {}));
}

/**
 * A picture as an image file, for CSS backgrounds: a BMP whose header says
 * its bytes are RGBA, so the pixels go in as they are. Revoke it when done.
 */
export function pictureUrl(picture: LivePicture): string {
  const { w, h } = picture.area;
  const head = new DataView(new ArrayBuffer(122));
  head.setUint16(0, 0x4d42, true); // "BM"
  head.setUint32(2, 122 + w * h * 4, true);
  head.setUint32(10, 122, true); // pixels start here
  head.setUint32(14, 108, true); // BITMAPV4HEADER
  head.setInt32(18, w, true);
  head.setInt32(22, -h, true); // top row first
  head.setUint16(26, 1, true);
  head.setUint16(28, 32, true);
  head.setUint32(30, 3, true); // BI_BITFIELDS: the masks below say which byte is which
  head.setUint32(34, w * h * 4, true);
  head.setUint32(54, 0x000000ff, true); // red
  head.setUint32(58, 0x0000ff00, true); // green
  head.setUint32(62, 0x00ff0000, true); // blue
  head.setUint32(66, 0xff000000, true); // alpha
  head.setUint32(70, 0x73524742, true); // sRGB
  return URL.createObjectURL(new Blob([head.buffer, picture.pixels], { type: "image/bmp" }));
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
  let channel: Channel<ArrayBuffer>;
  try {
    channel = new Channel<ArrayBuffer>();
  } catch {
    return false; // not in Arcbar (the browser preview): keep the wallpaper
  }
  channel.onmessage = (data) => {
    if (frames === channel) arrived(data);
  };
  frames = channel;
  asked = true;
  const ok = await inOrder(() => invoke<boolean | null>("backdrop_watch", { ...area, frames: channel })).catch(() => false);
  if (mine !== generation) return null;
  if (!ok) {
    stopLive();
    return false;
  }
  origin = windowOrigin;
  dpr = ratio;
  watching = true;
  return true;
}

/** Stop following: the bar shows in screen captures again. */
export function stopLive() {
  generation++;
  watching = false;
  if (frames) frames.onmessage = () => {};
  frames = null;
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
