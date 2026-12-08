import { getCurrentWindow as tauriWindow, primaryMonitor as tauriMonitor } from "../../../node_modules/@tauri-apps/api/window";
import { simActive } from "../active";
import { onSimEvent, simInvoke, simLabel, simScreen } from "../client";

function simWindow() {
  const label = simLabel();
  const sub = (name: string, handler: (event: { payload: unknown }) => void) => {
    const stop = onSimEvent(name, (payload) => handler({ payload }));
    return Promise.resolve(stop);
  };
  return {
    label,
    innerPosition: () => simInvoke("sim_rect"),
    scaleFactor: () => Promise.resolve(window.devicePixelRatio || 1),
    onMoved: (handler: (event: { payload: unknown }) => void) => sub("sim-moved", handler),
    onResized: (handler: (event: { payload: unknown }) => void) => sub("sim-resized", handler),
    onScaleChanged: (handler: (event: { payload: unknown }) => void) => sub("sim-scale", handler),
    startDragging: async () => {
      const rect = await simInvoke("sim_rect") as { x: number; y: number };
      const dpr = window.devicePixelRatio || 1;
      const origin = simScreen();
      const left = rect.x / dpr;
      const top = rect.y / dpr;
      const move = (event: PointerEvent) => {
        void simInvoke("sim_place", {
          x: left + (event.screenX - origin.x),
          y: top + (event.screenY - origin.y),
        });
      };
      const up = () => window.removeEventListener("pointermove", move);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up, { once: true });
    },
  };
}

export function getCurrentWindow() {
  return simActive() ? simWindow() : tauriWindow();
}

export function primaryMonitor() {
  if (!simActive()) return tauriMonitor();
  return simInvoke("sim_monitor");
}
