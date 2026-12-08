import { listen as tauriListen } from "../../../node_modules/@tauri-apps/api/event";
import { simActive } from "../active";
import { onSimEvent } from "../client";

export function listen<T>(event: string, handler: (event: { payload: T }) => void) {
  if (!simActive()) return tauriListen<T>(event, handler as (event: { payload: T }) => void);
  const stop = onSimEvent(event, (payload) => handler({ payload: payload as T }));
  return Promise.resolve(stop);
}
