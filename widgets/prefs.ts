import { useEffect, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";

/**
 * Small settings for widgets (the weather's place, the GitHub username),
 * kept in localStorage. Every Arcbar window shares it (one origin). A change
 * is announced to every window with a Tauri event (the browser's own
 * `storage` event doesn't reliably cross between Arcbar's windows), and to
 * the window that made it with an event of its own.
 */

const CHANGED = "arcbar-widget-pref";

export function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writePref<T>(key: string, value: T | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: key }));
  void emit(CHANGED, key).catch(() => {});
}

/** A widget setting, kept up to date when it changes in any window. */
export function usePref<T>(key: string, fallback: T): [T, (value: T | null) => void] {
  const [value, setValue] = useState<T>(() => readPref(key, fallback));
  useEffect(() => {
    const reread = () => setValue(readPref(key, fallback));
    const onStorage = (e: StorageEvent) => e.key === key && reread();
    const onLocal = (e: Event) => (e as CustomEvent<string>).detail === key && reread();
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGED, onLocal);
    const unlisten = listen<string>(CHANGED, (e) => e.payload === key && reread()).catch(() => () => {});
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(CHANGED, onLocal);
      void unlisten.then((stop) => stop()).catch(() => {});
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, (next) => writePref(key, next)];
}

/** A place for the weather. */
export type Place = { name: string; lat: number; lon: number };
export const WEATHER_PLACE = "arcbar.weather.place";
export const GITHUB_USER = "arcbar.github.user";

/**
 * Fetch JSON every `everyMs` while mounted (not in previews), keeping the last
 * good answer in localStorage under `cacheKey` so the widget shows it at once
 * next time. `url` null: nothing to fetch.
 */
export function useFetched<T>(url: string | null, everyMs: number, cacheKey: string, enabled = true) {
  const [data, setData] = useState<T | null>(() => readPref<{ url: string; data: T } | null>(cacheKey, null)?.data ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url || !enabled) return;
    const cached = readPref<{ url: string; data: T } | null>(cacheKey, null);
    setData(cached?.url === url ? cached.data : null);
    let alive = true;
    const load = () =>
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(r.status)))
        .then((next) => {
          if (!alive) return;
          setData(next);
          setFailed(false);
          localStorage.setItem(cacheKey, JSON.stringify({ url, data: next }));
        })
        .catch(() => alive && setFailed(true));
    void load();
    const id = window.setInterval(load, everyMs);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [url, everyMs, cacheKey, enabled]);
  return { data, failed };
}

/**
 * A GitHub username from whatever was typed or pasted: "name", "@name",
 * "github.com/name" or a profile link. Null if it can't be one.
 */
export function githubUsername(input: string): string | null {
  let name = input.trim();
  const link = /github\.com\/([^/?#\s]+)/i.exec(name);
  if (link) name = link[1];
  name = name.replace(/^@/, "");
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(name) ? name : null;
}

/** Ask Settings to open a widget's settings popup (payload: the widget's id). */
export const SETTINGS_GOTO = "settings-goto";
