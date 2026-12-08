import { openUrl as tauriOpenUrl } from "../../../node_modules/@tauri-apps/plugin-opener/dist-js/index.js";
import { simActive } from "../active";

export function openUrl(url: string | URL, openWith?: string) {
  if (simActive()) {
    window.open(String(url), "_blank", "noopener,noreferrer");
    return Promise.resolve();
  }
  return tauriOpenUrl(url, openWith);
}
