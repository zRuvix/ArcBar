import { invoke as tauriInvoke, isTauri as tauriIsTauri } from "../../../node_modules/@tauri-apps/api/core";
import type { InvokeArgs } from "../../../node_modules/@tauri-apps/api/core";
export { Channel } from "../../../node_modules/@tauri-apps/api/core";
import { simActive } from "../active";
import { simInvoke } from "../client";

export function isTauri() {
  return simActive() ? true : tauriIsTauri();
}

export function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  if (simActive()) return simInvoke(cmd, args) as Promise<T>;
  return tauriInvoke<T>(cmd, args);
}
