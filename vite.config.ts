import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  root: "tauri-src",
  plugins: [react()],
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
