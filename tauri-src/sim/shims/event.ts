import {
  emit as tauriEmit,
  emitTo as tauriEmitTo,
  listen as tauriListen,
} from "../../../node_modules/@tauri-apps/api/event";
import { simActive } from "../active";
import { onSimEvent } from "../client";

export function listen<T>(event: string, handler: (event: { payload: T }) => void) {
  if (!simActive()) return tauriListen<T>(event, handler as (event: { payload: T }) => void);
  const stop = onSimEvent(event, (payload) => handler({ payload: payload as T }));
  return Promise.resolve(stop);
}

/** Tauri's `emit` in the app; in the browser preview there's no other window to tell. */
export function emit(event: string, payload?: unknown) {
  if (!simActive()) return tauriEmit(event, payload);
  return Promise.resolve();
}

/** Tauri's `emitTo` in the app; in the browser preview there's no other window to tell. */
export function emitTo(target: string, event: string, payload?: unknown) {
  if (!simActive()) return tauriEmitTo(target, event, payload);
  return Promise.resolve();
}
