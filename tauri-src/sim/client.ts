import { simActive } from "./active";

type Pending = { resolve: (value: unknown) => void; reject: (error: unknown) => void };

const pending = new Map<number, Pending>();
const listeners = new Map<string, Set<(payload: unknown) => void>>();
let seq = 0;
let cursor = { x: 0, y: 0 };
let screen = { x: 0, y: 0 };

export function simLabel() {
  return new URLSearchParams(location.search).get("view") || "bar";
}

/** Desktop-relative pointer, corrected when the frame is zoomed. */
function placePointer(event: MouseEvent) {
  screen = { x: event.screenX, y: event.screenY };
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame || !window.innerWidth || !window.innerHeight) {
    cursor = { x: event.clientX, y: event.clientY };
    return;
  }
  cursor = {
    x: frame.left + event.clientX * (frame.width / window.innerWidth),
    y: frame.top + event.clientY * (frame.height / window.innerHeight),
  };
}

export function onSimEvent(name: string, cb: (payload: unknown) => void) {
  let set = listeners.get(name);
  if (!set) listeners.set(name, (set = new Set()));
  set.add(cb);
  return () => set.delete(cb);
}

export function simInvoke(cmd: string, args?: unknown) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    window.parent.postMessage({
      source: "arcbar-sim",
      op: "invoke",
      id,
      label: simLabel(),
      cmd,
      args: args ?? {},
      cursor,
      dpr: window.devicePixelRatio || 1,
      scale: frameScale(),
    }, location.origin);
  });
}

function frameScale() {
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame || !window.innerWidth) return 1;
  return frame.width / window.innerWidth;
}

function onMessage(event: MessageEvent) {
  if (event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.source !== "arcbar-sim") return;
  if (msg.op === "result") {
    const wait = pending.get(msg.id);
    if (!wait) return;
    pending.delete(msg.id);
    if (msg.ok) wait.resolve(msg.value);
    else wait.reject(msg.error ?? "Simulated command failed.");
    return;
  }
  if (msg.op === "event") {
    listeners.get(msg.event)?.forEach((cb) => cb(msg.payload));
    return;
  }
  if (msg.op === "focus") window.focus();
}

if (simActive() && window.parent !== window) {
  window.addEventListener("message", onMessage);
  window.addEventListener("pointermove", placePointer, true);
  window.addEventListener("pointerdown", placePointer, true);
  window.addEventListener("contextmenu", placePointer, true);
  window.addEventListener("blur", () => { void simInvoke("sim_blur"); });
}

export function simScreen() {
  return screen;
}
