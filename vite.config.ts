import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
const host = process.env.TAURI_DEV_HOST;
const simShim = (file: string) => fileURLToPath(new URL(`./tauri-src/sim/shims/${file}`, import.meta.url));

/**
 * Paces Glisse's two watch loops. While a lens bends marked content (the
 * dock's wallpaper, LiquidGlass.tsx), Glisse checks every frame, forever,
 * whether the glass has moved against what it bends (`ask`) and re-places the
 * lens (`follow`). Each check reads layout and walks computed styles, and the
 * loops keep the renderer awake at full refresh rate, which every Arcbar
 * window shares (one renderer process). Nothing on screen changes from them
 * unless something moved.
 *
 * Here they check every frame only for a second after something that can
 * move a lens (a window resize, a transition or animation on a glass or on
 * what it bends), and otherwise four times a second. Glisse's own resize
 * observers still refit at once. Applied to the dev pre-bundle and to the
 * build; if Glisse's code changes, this fails rather than quietly doing nothing.
 *
 * The window events "arcbar-glisse-hold" and "arcbar-glisse-release" pause
 * the checks and resume them: the bar's opening (Bar.tsx) clips the glass as
 * it opens, and a check meanwhile would see the lens stick out of what it
 * bends and let go of it.
 */
const PACE = `
const __arcbarPace = (() => {
  const IDLE_MS = 250;
  const AWAKE_MS = 1000;
  let awakeUntil = 0;
  let last = 0;
  let held = false;
  const waiting = new Map();
  const onFrame = (handle, entry) => {
    clearTimeout(entry.timer);
    entry.timer = 0;
    entry.frame = requestAnimationFrame((time) => {
      entry.frame = 0;
      if (held) return;
      waiting.delete(handle);
      entry.callback(time);
    });
  };
  const wake = (event) => {
    const target = event && event.target;
    if (event && event.type !== "resize" && !(target instanceof Element && target.matches(".lg-glass, [data-glisse-backdrop]"))) return;
    awakeUntil = performance.now() + AWAKE_MS;
    for (const [handle, entry] of waiting) if (entry.timer) onFrame(handle, entry);
  };
  if (typeof window !== "undefined") {
    for (const type of ["resize", "transitionrun", "animationstart"]) window.addEventListener(type, wake, { capture: true, passive: true });
    window.addEventListener("arcbar-glisse-hold", () => { held = true; });
    window.addEventListener("arcbar-glisse-release", () => {
      held = false;
      for (const [handle, entry] of waiting) if (!entry.frame) onFrame(handle, entry);
    });
  }
  return {
    request(callback) {
      const handle = ++last;
      const entry = { callback, timer: 0, frame: 0 };
      waiting.set(handle, entry);
      if (performance.now() < awakeUntil) onFrame(handle, entry);
      else entry.timer = setTimeout(() => onFrame(handle, entry), IDLE_MS);
      return handle;
    },
    cancel(handle) {
      const entry = waiting.get(handle);
      if (!entry) return;
      clearTimeout(entry.timer);
      cancelAnimationFrame(entry.frame);
      waiting.delete(handle);
    },
  };
})();
`;
const PACED: [string, string, number][] = [
  ["cancelAnimationFrame(asking)", "__arcbarPace.cancel(asking)", 2],
  ["requestAnimationFrame(ask)", "__arcbarPace.request(ask)", 2],
  ["requestAnimationFrame(follow)", "__arcbarPace.request(follow)", 2],
];
// Named after its code: Vite keeps the dev pre-bundle until its config
// changes, and an edit to PACE alone wouldn't count.
const hashOf = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0).toString(36);
const glissePace = {
  name: `arcbar-glisse-pace-${hashOf(PACE + JSON.stringify(PACED))}`,
  transform(code: string, id: string) {
    if (!/[\\/]glisse[\\/]dist[\\/]index\.js$/.test(id.split("?")[0])) return null;
    let out = code;
    for (const [from, to, count] of PACED) {
      const found = out.split(from).length - 1;
      if (found !== count) {
        throw new Error(`arcbar-glisse-pace: expected ${count} × "${from}" in glisse, found ${found}. Glisse changed; update PACED in vite.config.ts.`);
      }
      out = out.split(from).join(to);
    }
    const directive = /^\s*["']use client["'];?\s*/.exec(out)?.[0] ?? "";
    return { code: directive + PACE + out.slice(directive.length), map: null };
  },
};

// https://vite.dev/config/
export default defineConfig(() => ({
  root: "tauri-src",
  plugins: [react(), glissePace],
  // Dev serves Glisse pre-bundled, which the plugins above don't see.
  optimizeDeps: { rolldownOptions: { plugins: [glissePace] } },
  // Browser preview at /sim answers the Tauri calls itself. Exact matches so
  // the shims can still import the real packages (`core.js`, not `core`).
  resolve: {
    alias: [
      { find: /^@tauri-apps\/api\/core$/, replacement: simShim("core.ts") },
      { find: /^@tauri-apps\/api\/event$/, replacement: simShim("event.ts") },
      { find: /^@tauri-apps\/api\/window$/, replacement: simShim("window.ts") },
      { find: /^@tauri-apps\/plugin-opener$/, replacement: simShim("opener.ts") },
    ],
  },
  // One stylesheet for every window, in import order, like dev serves it.
  // Split per window, the production build loads shared CSS in a different
  // order than dev, and rules of equal weight then resolve differently (the
  // Today panel lost its width that way).
  build: { outDir: "../dist", emptyOutDir: true, cssCodeSplit: false },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. native changes are handled by Tauri's watcher
      ignored: ["**/rust-src/**"],
      // 4. only react once a saved file has stopped changing. Editors and tools
      //    often truncate a file and then write it; reading in between caches an
      //    empty module, and since every window loads one bundle, the whole bar
      //    then fails to render until Vite is restarted.
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 25 },
    },
  },
}));
