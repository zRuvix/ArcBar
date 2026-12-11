import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { usePref } from "./prefs";

/**
 * The Cleaner widget's data (rust-src/src/widgets/cleaner.rs): Windows' temp
 * files, the caches Node.js, Python, Rust and Go tools keep, and build
 * folders (node_modules, target, Python caches) in the project folders you
 * pick (Settings › Widgets).
 */

export type CleanerGroup = "system" | "node" | "python" | "rust" | "other" | "projects";

export type CleanerItem = {
  id: string;
  group: CleanerGroup;
  label: string;
  kind: "node_modules" | "target" | "python caches" | null;
  detail: string;
  bytes: number;
  files: number;
  lastUsed: number | null;
  suggested: boolean;
};

export type CleanerReport = { items: CleanerItem[]; checkedAt: number; roots: string[]; partial: boolean };
export type Cleaned = { freed: number; skipped: number; report: CleanerReport };

/** Project folders to look in for build folders: absolute paths. */
export const CLEANER_ROOTS = "arcbar.cleaner.roots";

export const GROUPS: { id: CleanerGroup; label: string }[] = [
  { id: "system", label: "Windows" },
  { id: "node", label: "Node.js" },
  { id: "python", label: "Python" },
  { id: "rust", label: "Rust" },
  { id: "other", label: "Other tools" },
  { id: "projects", label: "Project folders" },
];

/** Look again on its own this often while on the bar. */
const RESCAN_MS = 60 * 60_000;

/** "1.4 GB", "820 MB", "12 KB". */
export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit >= 3 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** "today", "3 days ago", "5 weeks ago", "4 months ago". */
export function formatAge(at: number | null, now = Date.now()) {
  if (!at) return "";
  const days = Math.floor((now - at) / 86_400_000);
  if (days < 1) return "used today";
  if (days < 14) return `used ${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 60) return `used ${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `used ${Math.floor(days / 30)} months ago`;
  return `used ${Math.floor(days / 365)} years ago`;
}

export const suggestedBytes = (report: CleanerReport | null) =>
  report?.items.reduce((sum, item) => sum + (item.suggested ? item.bytes : 0), 0) ?? 0;

/** A made-up report for previews (Settings) and the browser preview. */
export const SAMPLE_REPORT: CleanerReport = {
  checkedAt: Date.now(),
  roots: ["D:\\Projects"],
  partial: false,
  items: [
    { id: "temp", group: "system", label: "Your temp files", kind: null, detail: "C:\\Users\\you\\AppData\\Local\\Temp", bytes: 1_840_000_000, files: 5120, lastUsed: null, suggested: true },
    { id: "npm", group: "node", label: "npm cache", kind: null, detail: "C:\\Users\\you\\AppData\\Local\\npm-cache", bytes: 2_310_000_000, files: 48_000, lastUsed: null, suggested: true },
    { id: "pip", group: "python", label: "pip cache", kind: null, detail: "C:\\Users\\you\\AppData\\Local\\pip\\Cache", bytes: 640_000_000, files: 1900, lastUsed: null, suggested: true },
    { id: "cargo-crates", group: "rust", label: "Downloaded crates", kind: null, detail: "C:\\Users\\you\\.cargo\\registry\\cache", bytes: 910_000_000, files: 2400, lastUsed: null, suggested: true },
    { id: "p:old-site", group: "projects", label: "old-site", kind: "node_modules", detail: "D:\\Projects\\old-site\\node_modules", bytes: 1_120_000_000, files: 61_000, lastUsed: Date.now() - 120 * 86_400_000, suggested: true },
    { id: "p:game", group: "projects", label: "game", kind: "target", detail: "D:\\Projects\\game\\target", bytes: 3_400_000_000, files: 9800, lastUsed: Date.now() - 2 * 86_400_000, suggested: false },
  ],
};

/**
 * The latest scan, kept fresh: fetched at once, rescanned when it's missing,
 * older than an hour, or the project folders change. `scan` looks again now.
 */
export function useCleanerReport(enabled: boolean) {
  const live = enabled && isTauri();
  const [roots] = usePref<string[]>(CLEANER_ROOTS, []);
  const [report, setReport] = useState<CleanerReport | null>(live ? null : SAMPLE_REPORT);
  const [scanning, setScanning] = useState(false);
  const rootsRef = useRef(roots);
  rootsRef.current = roots;

  const scan = async () => {
    if (!live) return;
    setScanning(true);
    try {
      setReport(await invoke<CleanerReport>("cleaner_scan", { roots: rootsRef.current }));
    } catch {
      /* the next look will do */
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!live) return;
    let alive = true;
    const refresh = () =>
      invoke<CleanerReport | null>("cleaner_last")
        .then((last) => {
          if (!alive) return;
          const sameRoots = last && JSON.stringify(last.roots) === JSON.stringify(rootsRef.current.filter(Boolean));
          if (last) setReport(last);
          if (!last || !sameRoots || Date.now() - last.checkedAt > RESCAN_MS) void scan();
        })
        .catch(() => {});
    void refresh();
    const unlisten = listen("cleaner-updated", () => {
      void invoke<CleanerReport | null>("cleaner_last").then((last) => alive && last && setReport(last));
    });
    const id = window.setInterval(() => void scan(), RESCAN_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
      void unlisten.then((stop) => stop()).catch(() => {});
    };
  }, [live, JSON.stringify(roots)]); // eslint-disable-line react-hooks/exhaustive-deps

  return { report, scanning, scan, roots };
}
