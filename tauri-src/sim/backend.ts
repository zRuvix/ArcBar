import { icons } from "./icons";
import { desktopWallpaper } from "./wallpaper";
import { SAMPLE_REPORT, type CleanerReport } from "../../widgets/cleaner";

type Edge = "top" | "bottom";
type Zone = "left" | "center" | "right";
type Place = { kind: string; zone: Zone };
type Appearance = {
  style: string;
  accent: string;
  app_tiles: boolean;
  own_panel: boolean;
  own_quick: boolean;
  own_toasts: boolean;
  app_spacing: string;
  app_gap: number;
  start_icon: string;
  widget_wallpaper: boolean;
  live_glass: boolean;
  custom_theme: { kind: string; from: string; to: string; angle: number; opacity: number };
};
type Note = { order: number; aumid: string; app: string; icon: string | null; title: string; body: string; time: number };
type App = {
  path: string;
  name: string;
  windows: number[];
  aumid: string | null;
  mentions: number | null;
  icon: string;
  canEnd: boolean;
  active: boolean;
};
type Win = {
  x: number;
  y: number;
  w: number;
  h: number;
  zoom: number;
  visible: boolean;
  z: number;
  pointer: boolean;
  anchor: { x: number; y: number } | null;
  measured: { w: number; h: number } | null;
  selection: string | null;
};

const BUILTIN = ["tray", "battery", "clock"];
const SHIPPED = new Set([
  ...BUILTIN,
  "spotify", "system", "network", "focus",
  "digital-clock", "digital-clock-date", "analog-clock", "analog-clock-date",
  "flip-clock", "flip-clock-date", "condensed-clock", "condensed-clock-date",
  "serif-clock", "serif-clock-date", "mono-clock", "mono-clock-date",
  "handwritten-clock", "handwritten-clock-date",
  "claude-limits", "codex-limits", "grok-limits", "antigravity-limits",
  "cleaner",
]);
const THEMES = new Set(["liquid", "black", "frost", "tinted", "ocean", "aurora", "ember", "custom"]);
const START_ICONS = new Set([
  "classic", "windows-11", "windows-10", "windows-8", "windows-7", "windows-xp", "windows-98",
  "fluent-blue", "midnight", "porcelain", "manga-burst", "opal-cloud", "walnut", "field-camo",
  "sunset-drive", "deep-space", "liquid-cosmos", "confetti-party", "candy-wave", "slime-lab",
  "circuit-board", "hypnotic-ink", "sweetheart", "magma-flow", "cloud-nine", "prism-stripe",
  "pixel-quest", "blueprint", "terrazzo", "liquid-chrome", "alpine-ink", "racing-club", "custom",
]);
const FLYOUTS = ["today", "quick", "spotify", "ai-limits", "cleaner"];
const POPUPS = new Set(["menu", "today", "quick", "spotify", "ai-limits", "cleaner", "toasts", "tip"]);
const SCALED = new Set(["spotify", "ai-limits", "cleaner"]);
const LABELS = ["bar", "settings", "menu", "today", "quick", "spotify", "ai-limits", "cleaner", "toasts", "tip"];
const SETTINGS_HWND = 1;
const SAVE_KEY = "arcbar.sim.v1";

const wall = desktopWallpaper();
let hwnd = 200;
let zTop = 40;
let tipSeq = 0;
let tipAnchor: [number, number] = [0, 0];
let noteOrder = 10;
let opening: string | null = null;
let focusedLabel = "bar";
let menuAnchor = { x: 0, y: 0 };
let menuTarget: App | null = null;
let settingsWanted = false;
let settingsReady = false;
let settingsMoved = false;
let settingsMinimized = false;
let settingsFront = false;
let startOpen = false;
let taskOpen = false;
let quitOpen = false;
let notice: string | null = null;
let noticeTimer = 0;
let row: string[] = [];
let customIcon: string | null = null;
let greeted = false;

const viewport = {
  w: typeof window !== "undefined" ? window.innerWidth : 1280,
  h: typeof window !== "undefined" ? window.innerHeight : 800,
};

const frames = new Map<string, Window>();
const ready = new Set<string>();
const pending: { label: string; event: string; payload: unknown }[] = [];
const closed = new Map<string, { t: number; x: number; y: number; selection: string | null }>();
const mount = new Set<string>(["bar"]);
const watchers = new Set<() => void>();

function appearance(): Appearance {
  return {
    style: "liquid",
    accent: "#0a84ff",
    app_tiles: true,
    own_panel: true,
    own_quick: true,
    own_toasts: true,
    app_spacing: "normal",
    app_gap: 8,
    start_icon: "classic",
    widget_wallpaper: true,
    live_glass: true,
    custom_theme: { kind: "gradient", from: "#5e5ce6", to: "#ff375f", angle: 110, opacity: 70 },
  };
}

const prefs = {
  edge: "top" as Edge,
  hideTaskbar: true,
  startWithWindows: true,
  appearance: appearance(),
  pinned: [] as string[],
  sideGap: 0.05,
  barSize: 80,
  widgets: [
    { kind: "spotify", zone: "right" },
    { kind: "system", zone: "right" },
    { kind: "network", zone: "right" },
    { kind: "focus", zone: "right" },
    { kind: "claude-limits", zone: "right" },
    { kind: "tray", zone: "right" },
    { kind: "battery", zone: "right" },
    { kind: "clock", zone: "right" },
  ] as Place[],
  installed: [] as Record<string, unknown>[],
  removed: [] as string[],
};

function app(path: string, name: string, icon: string, aumid: string, windows: number[], extra: Partial<App> = {}): App {
  return { path, name, icon, aumid, windows, mentions: null, canEnd: true, active: false, ...extra };
}

const catalog: App[] = [
  app("C:\\Windows\\explorer.exe", "File Explorer", icons.explorer, "Microsoft.Windows.Explorer", [101], { canEnd: false }),
  app("C:\\Program Files\\Microsoft\\Edge\\msedge.exe", "Microsoft Edge", icons.edge, "MSEdge", [102], { active: true }),
  app("C:\\Apps\\Code\\Code.exe", "Visual Studio Code", icons.code, "Code", [103, 104]),
  app("C:\\Apps\\Discord\\Discord.exe", "Discord", icons.discord, "com.squirrel.Discord", [105], { mentions: 4 }),
  app("C:\\Apps\\Spotify\\Spotify.exe", "Spotify", icons.spotify, "Spotify", [106]),
  app("C:\\Apps\\Terminal\\wt.exe", "Terminal", icons.terminal, "Microsoft.WindowsTerminal", []),
  app("C:\\Apps\\Figma\\Figma.exe", "Figma", icons.figma, "Figma", [107]),
];
prefs.pinned = catalog.filter((item) => item.name !== "Figma").map((item) => item.path);

const quick = {
  volume: 0.62,
  muted: false,
  brightness: 74,
  wifi: true as boolean | null,
  wifi_connected: true,
  wifi_name: "Arcbar" as string | null,
  bluetooth: true as boolean | null,
  flight: false,
  system_flight: false,
  flight_restore_pending: false,
  night_light: false as boolean | null,
  dark_mode: true,
  stay_awake: false,
};
const networks = [
  { id: "417263626172", name: "Arcbar", signal: 92, secured: true, saved: true, connected: true, can_connect: true },
  { id: "53747564696F", name: "Studio 5G", signal: 71, secured: true, saved: true, connected: false, can_connect: true },
  { id: "4E65696768", name: "Neighbour with a rather long network name", signal: 48, secured: true, saved: false, connected: false, can_connect: true },
  { id: "43616665", name: "Cafe Guest", signal: 35, secured: false, saved: false, connected: false, can_connect: true },
  { id: "576F726B", name: "Work", signal: 22, secured: true, saved: false, connected: false, can_connect: false },
];
/** Connected network follows the radio; null leaves them all. */
function joinNetwork(id: string | null) {
  for (const item of networks) item.connected = item.id === id;
  const current = networks.find((item) => item.connected);
  quick.wifi_connected = !!current;
  quick.wifi_name = current?.name ?? null;
}
const outputs = [
  { id: "speakers", name: "Speakers (Realtek Audio)", default: true },
  { id: "headphones", name: "Headphones (Arcbuds)", default: false },
];
const mixer = [
  { key: "system", name: "System sounds", icon: null as string | null, volume: 0.5, muted: false },
  { key: catalog[1].path.toLowerCase(), name: "Microsoft Edge", icon: icons.edge, volume: 0.8, muted: false },
  { key: catalog[3].path.toLowerCase(), name: "Discord", icon: icons.discord, volume: 0.4, muted: false },
];
const devices = [
  { id: "buds", name: "Arcbuds", kind: "audio", connected: true, battery: 81, can_connect: true },
  { id: "mouse", name: "Studio Mouse", kind: "peripheral", connected: true, battery: 54, can_connect: false },
  { id: "phone", name: "Pixel", kind: "phone", connected: false, battery: null as number | null, can_connect: false },
];
let tray = [
  { path: catalog[3].path, name: "Discord", icon: icons.discord },
  { path: catalog[4].path, name: "Spotify", icon: icons.spotify },
  { path: "C:\\Apps\\Cloud\\Cloud.exe", name: "Cloud", icon: icons.cloud },
];
const tracks = [
  { title: "Midnight Glass", artist: "Lumen Park", hue: 162 },
  { title: "Soft Static", artist: "North Arcade", hue: 262 },
  { title: "Harbour Lights", artist: "Kite District", hue: 206 },
  { title: "Paper Moons", artist: "Yellow Room", hue: 28 },
];
let track = 0;
let playing = true;
const limits = new Map<string, ReturnType<typeof limitSnapshot>>();
/** Cleaner (widgets/cleaner.ts): a made-up scan, emptied as it's cleaned.
 *  Read at call time: widgets/cleaner.ts imports this module (through the
 *  Tauri shim), so its sample may not exist yet while this one loads. */
let cleanerSim: CleanerReport | null = null;
const cleanerReport = () => (cleanerSim ??= SAMPLE_REPORT);
const notes: Note[] = [
  note("MSEdge", "Microsoft Edge", icons.edge, "Design review", "The dock sim is ready to click through.", 12),
  note("com.squirrel.Discord", "Discord", icons.discord, "3 new messages", "in #dock-feedback", 46),
  note("Code", "Visual Studio Code", icons.code, "Build finished", "The bar compiled and the panels are warm.", 95),
];

function note(aumid: string, appName: string, icon: string, title: string, body: string, minutesAgo: number): Note {
  return { order: ++noteOrder, aumid, app: appName, icon, title, body, time: Date.now() - minutesAgo * 60_000 };
}

function cover(hue: number) {
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${hue} 70% 58%)"/><stop offset="1" stop-color="hsl(${(hue + 36) % 360} 65% 32%)"/></linearGradient></defs><rect width="80" height="80" fill="url(#g)"/><circle cx="58" cy="24" r="10" fill="rgba(255,255,255,0.35)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(markup)}`;
}

function limitSnapshot(provider: string) {
  const rows: Record<string, [string, number, number][]> = {
    claude: [["Session (5h)", 34, 29], ["Weekly", 70, 2885], ["Weekly · Sonnet", 35, 2885]],
    codex: [["Session (5h)", 43, 72], ["Weekly", 66, 5960]],
    grok: [["Monthly", 72, 18740]],
    antigravity: [["Gemini Pro · 5-hour", 82, 48], ["Gemini Flash · 5-hour", 37, 114]],
  };
  const plans: Record<string, string> = { claude: "Pro", codex: "Plus", grok: "Super", antigravity: "Pro" };
  return {
    provider,
    plan: plans[provider] ?? null,
    checkedAt: new Date().toISOString(),
    windows: (rows[provider] ?? []).map(([label, usedPercent, minutes]) => ({
      label,
      usedPercent,
      resetsAt: new Date(Date.now() + minutes * 60_000).toISOString(),
      resetSinceSnapshot: false,
    })),
    notes: [] as string[],
    error: null as string | null,
  };
}

function blankWindow(w: number, h: number): Win {
  return { x: 0, y: 0, w, h, zoom: 1, visible: false, z: 16, pointer: true, anchor: null, measured: null, selection: null };
}

const windows: Record<string, Win> = {
  bar: { ...blankWindow(viewport.w, 80), visible: true, z: 24, pointer: true },
  settings: blankWindow(820, 520),
  menu: blankWindow(240, 160),
  today: blankWindow(360, 520),
  quick: blankWindow(360, 640),
  spotify: blankWindow(380, 280),
  "ai-limits": blankWindow(380, 360),
  cleaner: blankWindow(380, 520),
  toasts: blankWindow(360, 80),
  tip: { ...blankWindow(160, 48), pointer: false },
};

type Call = { label: string; args: Record<string, unknown>; cursor: { x: number; y: number }; dpr: number; scale: number };

function num(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function text(value: unknown) {
  return typeof value === "string" ? value : "";
}
function flag(value: unknown) {
  return value === true;
}

function touch() {
  watchers.forEach((fn) => fn());
}
let saveTimer = 0;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      sessionStorage.setItem(SAVE_KEY, JSON.stringify({ prefs, row, customIcon, quick, track, playing, notes }));
    } catch { /* a large custom icon can exceed the quota */ }
  }, 200);
}

function restore() {
  try {
    const raw = sessionStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as {
      prefs?: typeof prefs;
      row?: string[];
      customIcon?: string | null;
      quick?: typeof quick;
      track?: number;
      playing?: boolean;
      notes?: Note[];
    };
    if (saved.prefs) Object.assign(prefs, saved.prefs, { appearance: { ...appearance(), ...saved.prefs.appearance } });
    if (Array.isArray(saved.row)) row = saved.row;
    if (typeof saved.customIcon === "string" || saved.customIcon === null) customIcon = saved.customIcon ?? null;
    if (saved.quick) Object.assign(quick, saved.quick);
    if (typeof saved.track === "number") track = saved.track % tracks.length;
    if (typeof saved.playing === "boolean") playing = saved.playing;
    if (Array.isArray(saved.notes) && saved.notes.length) {
      notes.splice(0, notes.length, ...saved.notes);
      noteOrder = Math.max(noteOrder, ...notes.map((item) => item.order));
    }
  } catch { /* keep the built-in scene */ }
}

function post(label: string, message: Record<string, unknown>) {
  frames.get(label)?.postMessage({ source: "arcbar-sim", ...message }, location.origin);
}
function canSend(label: string) {
  return frames.has(label) && (!POPUPS.has(label) || ready.has(label));
}
function emit(event: string, payload: unknown, target?: string) {
  const labels = target ? [target] : [...frames.keys()];
  for (const label of labels) {
    if (!canSend(label)) {
      if (target) enqueue(label, event, payload);
      continue;
    }
    post(label, { op: "event", event, payload });
  }
}
function enqueue(label: string, event: string, payload: unknown) {
  pending.push({ label, event, payload });
  const cap = label === "toasts" ? 3 : 1;
  const mine = pending.filter((item) => item.label === label);
  while (mine.length > cap) {
    const index = pending.findIndex((item) => item.label === label);
    pending.splice(index, 1);
    mine.shift();
  }
}
function flush(label: string) {
  const mine = pending.filter((item) => item.label === label);
  for (const item of mine) {
    const index = pending.indexOf(item);
    if (index >= 0) pending.splice(index, 1);
    post(label, { op: "event", event: item.event, payload: item.payload });
  }
}
function cancel(label: string) {
  for (let i = pending.length - 1; i >= 0; i--) if (pending[i].label === label) pending.splice(i, 1);
}

function barZoom() {
  return Math.min(104, Math.max(56, prefs.barSize)) / 80;
}
function layoutBar() {
  const task = prefs.hideTaskbar ? 0 : 48;
  const size = Math.min(104, Math.max(56, prefs.barSize));
  const gap = Math.min(0.3, Math.max(0, prefs.sideGap)) * viewport.w;
  const bar = windows.bar;
  bar.w = Math.max(240, viewport.w - gap * 2);
  bar.h = size;
  bar.x = gap;
  bar.y = prefs.edge === "top" ? task : Math.max(0, viewport.h - task - size);
  bar.zoom = barZoom();
  bar.visible = true;
  if (!settingsMoved) {
    windows.settings.x = Math.max(12, (viewport.w - windows.settings.w) / 2);
    windows.settings.y = Math.max(12, (viewport.h - windows.settings.h) / 2);
  }
  for (const label of [...FLYOUTS, "menu", "tip", "toasts"]) {
    const win = windows[label];
    if (!win.visible || !win.anchor || !win.measured) continue;
    if (label === "tip") placeTip(win.measured.w, win.measured.h);
    else if (label === "toasts") placeToasts(win.measured.w, win.measured.h);
    else placePopup(label, win.anchor, win.measured.w * win.zoom, win.measured.h * win.zoom, win.zoom);
  }
  emitGeom("bar");
  touch();
}
function emitGeom(label: string) {
  const win = windows[label];
  if (!win || !frames.has(label)) return;
  const dpr = window.devicePixelRatio || 1;
  post(label, { op: "event", event: "sim-moved", payload: { x: win.x * dpr, y: win.y * dpr } });
  post(label, { op: "event", event: "sim-resized", payload: { width: win.w * dpr, height: win.h * dpr } });
}
function focusWindow(label: string) {
  if (focusedLabel !== label) emit("tauri://blur", null, focusedLabel);
  focusedLabel = label;
  emit("tauri://focus", null, label);
  post(label, { op: "focus" });
}
function show(label: string, focus = true) {
  const win = windows[label];
  win.visible = true;
  win.pointer = label !== "tip";
  win.z = ++zTop;
  ensure(label);
  emitGeom(label);
  if (focus && label !== "tip" && label !== "toasts") focusWindow(label);
  touch();
}
function hide(label: string) {
  windows[label].visible = false;
  windows[label].pointer = false;
  if (focusedLabel === label) {
    emit("tauri://blur", null, label);
    focusedLabel = "bar";
  }
  touch();
}
function placePopup(label: string, anchor: { x: number; y: number }, width: number, height: number, zoom = 1) {
  const win = windows[label];
  const gap = 6;
  const bar = windows.bar;
  const onBar = anchor.x >= bar.x && anchor.x <= bar.x + bar.w && anchor.y >= bar.y && anchor.y <= bar.y + bar.h;
  const lower = anchor.y > viewport.h / 2;
  let y = anchor.y + gap;
  if (onBar && lower) y = bar.y - height - gap;
  else if (onBar && !lower) y = bar.y + bar.h + gap;
  else if (lower) y = anchor.y - height - gap;
  const x = Math.min(Math.max(gap, anchor.x - width / 2), Math.max(gap, viewport.w - width - gap));
  y = Math.min(Math.max(gap, y), Math.max(gap, viewport.h - height - gap));
  win.x = x;
  win.y = y;
  win.w = width;
  win.h = height;
  win.zoom = zoom;
  win.anchor = anchor;
  emitGeom(label);
}
function placeTip(width: number, height: number) {
  const bar = windows.bar;
  const gap = 2;
  const x = Math.min(Math.max(bar.x, (tipAnchor[0] + tipAnchor[1]) / 2 - width / 2), Math.max(bar.x, bar.x + bar.w - width));
  const y = prefs.edge === "top" ? bar.y + bar.h + gap : bar.y - height - gap;
  const win = windows.tip;
  win.x = x;
  win.y = y;
  win.w = width;
  win.h = height;
  win.zoom = 1;
  win.measured = { w: width, h: height };
  win.anchor = { x, y };
  emitGeom("tip");
}
function placeToasts(width: number, height: number) {
  const bar = windows.bar;
  const gap = 8;
  const win = windows.toasts;
  win.w = width;
  win.h = height;
  win.x = Math.max(bar.x, bar.x + bar.w - width - gap);
  win.y = prefs.edge === "top" ? bar.y + bar.h + gap : bar.y - height - gap;
  win.zoom = 1;
  win.measured = { w: width, h: height };
  win.anchor = { x: win.x, y: win.y };
  emitGeom("toasts");
}

function ensure(label: string) {
  if (mount.has(label)) return;
  mount.add(label);
  touch();
}
function dismiss(label: string) {
  if (opening === label) opening = null;
  cancel(label);
  hide(label);
}
function rememberClose(label: string, cursor: { x: number; y: number }) {
  closed.set(label, { t: performance.now(), x: cursor.x, y: cursor.y, selection: windows[label].selection });
}
function justClosed(label: string, cursor: { x: number; y: number }, selection: string | null) {
  const hit = closed.get(label);
  if (!hit || hit.selection !== selection) return false;
  return performance.now() - hit.t < 400 && Math.hypot(hit.x - cursor.x, hit.y - cursor.y) < 28;
}
function toggleFlyout(label: string, event: string, selection: string | null, cursor: { x: number; y: number }) {
  const win = windows[label];
  const same = win.selection === selection;
  if (same && (opening === label || win.visible)) {
    rememberClose(label, cursor);
    dismiss(label);
    return;
  }
  if (justClosed(label, cursor, selection)) return;
  for (const other of FLYOUTS) if (other !== label) dismiss(other);
  dismiss("menu");
  startOpen = false;
  win.selection = selection;
  win.anchor = cursor;
  opening = label;
  ensure(label);
  emit(event, selection, label);
  touch();
}

function widgetState() {
  return {
    layout: prefs.widgets.map((item) => ({ ...item })),
    installed: prefs.installed.map((item) => ({ ...item })),
  };
}
function known(kind: string) {
  return SHIPPED.has(kind) || prefs.installed.some((item) => item.id === kind);
}
function addWidget(kind: string) {
  if (!known(kind)) return;
  prefs.removed = prefs.removed.filter((item) => item !== kind);
  if (prefs.widgets.some((item) => item.kind === kind)) return;
  const rank = (name: string) => BUILTIN.indexOf(name);
  const mine = rank(kind);
  const at = mine >= 0
    ? prefs.widgets.findIndex((item) => item.zone === "right" && rank(item.kind) > mine)
    : prefs.widgets.findIndex((item) => item.zone === "right" && BUILTIN.includes(item.kind));
  prefs.widgets.splice(at < 0 ? prefs.widgets.length : at, 0, { kind, zone: "right" });
}
function removeWidget(kind: string) {
  prefs.widgets = prefs.widgets.filter((item) => item.kind !== kind);
  if (BUILTIN.includes(kind) && !prefs.removed.includes(kind)) prefs.removed.push(kind);
}
function publishWidgets() {
  emit("widgets-changed", widgetState());
  persist();
}

function findApp(path: string) {
  const key = path.toLowerCase();
  return catalog.find((item) => item.path.toLowerCase() === key);
}
function byHwnd(hwnd: number) {
  return catalog.find((item) => item.windows.includes(hwnd));
}
function items() {
  const pinned = new Set(prefs.pinned.map((path) => path.toLowerCase()));
  const running = catalog.filter((item) => item.windows.length > 0);
  const out: Record<string, unknown>[] = [];
  const push = (item: App, isPinned: boolean) => out.push({
    key: item.path.toLowerCase(),
    path: item.path,
    name: item.name,
    windows: item.windows,
    active: item.active,
    pinned: isPinned,
    pinnable: item.name !== "Arcbar Settings",
    aumid: item.aumid,
    mentions: item.mentions,
  });
  for (const path of prefs.pinned) {
    const item = findApp(path);
    if (item) push(item, true);
  }
  for (const item of running) if (!pinned.has(item.path.toLowerCase())) push(item, false);
  if (settingsWanted || settingsMinimized) {
    push({
      path: "arcbar:settings",
      name: "Arcbar Settings",
      windows: [SETTINGS_HWND],
      aumid: "Arcbar.Settings",
      mentions: null,
      icon: icons.settings,
      canEnd: false,
      active: settingsFront,
    }, false);
  }
  if (!row.length) return out;
  const rank = (key: string) => row.indexOf(key);
  const placed = out.filter((item) => rank(String(item.key)) >= 0).sort((a, b) => rank(String(a.key)) - rank(String(b.key)));
  const fresh = out.filter((item) => rank(String(item.key)) < 0);
  return [...placed, ...fresh];
}
function refreshApps() {
  emit("windows-changed", null);
  emit("pinned-changed", null);
}
function activate(hwnd: number) {
  if (hwnd === SETTINGS_HWND) {
    if (windows.settings.visible && settingsFront) {
      settingsFront = false;
      settingsMinimized = true;
      hide("settings");
      refreshApps();
      return;
    }
    openSettings();
    return;
  }
  const item = byHwnd(hwnd);
  if (!item) return;
  if (item.active) {
    item.active = false;
    refreshApps();
    return;
  }
  settingsFront = false;
  for (const app of catalog) app.active = false;
  item.active = true;
  item.mentions = null;
  refreshApps();
}
function launch(path: string) {
  if (path === "arcbar:settings") {
    openSettings();
    return;
  }
  const item = findApp(path);
  if (!item) return;
  if (!item.windows.length) item.windows = [++hwnd];
  settingsFront = false;
  for (const app of catalog) app.active = app === item;
  item.mentions = null;
  startOpen = false;
  refreshApps();
  touch();
}
function endTask(item: App) {
  emit("app-ended", item.path, "bar");
  window.setTimeout(() => {
    item.windows = [];
    item.active = false;
    refreshApps();
  }, 900);
}

function openSettings() {
  settingsWanted = true;
  settingsMinimized = false;
  settingsFront = true;
  for (const app of catalog) app.active = false;
  ensure("settings");
  startOpen = false;
  for (const label of FLYOUTS) dismiss(label);
  dismiss("menu");
  if (settingsReady) show("settings");
  refreshApps();
  touch();
}
function hideSettings() {
  settingsWanted = false;
  settingsMinimized = false;
  settingsFront = false;
  hide("settings");
  refreshApps();
}

function setNotice(text: string) {
  notice = text;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice = null;
    touch();
  }, 2600);
  touch();
}

function nowPlaying() {
  const song = tracks[track % tracks.length];
  return {
    active: true,
    title: song.title,
    artist: song.artist,
    playing,
    art: cover(song.hue),
    can_prev: true,
    can_next: true,
  };
}

function hex(value: string) {
  const digits = value.trim().replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(digits)) return null;
  if (digits.length === 6) return `#${digits.toLowerCase()}`;
  if (digits.length === 3) return `#${digits.toLowerCase().replace(/./g, (char) => char + char)}`;
  return null;
}
function applyAppearance(patch: Record<string, unknown>) {
  const look = prefs.appearance;
  if (typeof patch.style === "string" && THEMES.has(patch.style)) look.style = patch.style;
  if (typeof patch.accent === "string") look.accent = patch.accent;
  if (typeof patch.app_tiles === "boolean") look.app_tiles = patch.app_tiles;
  if (typeof patch.own_panel === "boolean") look.own_panel = patch.own_panel;
  if (typeof patch.own_quick === "boolean") look.own_quick = patch.own_quick;
  if (typeof patch.app_spacing === "string") look.app_spacing = patch.app_spacing;
  if (typeof patch.app_gap === "number") look.app_gap = Math.max(0, Math.min(20, patch.app_gap));
  if (typeof patch.start_icon === "string" && START_ICONS.has(patch.start_icon)) look.start_icon = patch.start_icon;
  if (typeof patch.widget_wallpaper === "boolean") look.widget_wallpaper = patch.widget_wallpaper;
  if (typeof patch.live_glass === "boolean") look.live_glass = patch.live_glass;
  const theme = patch.custom_theme;
  if (theme && typeof theme === "object") {
    const custom = theme as Appearance["custom_theme"];
    const from = hex(String(custom.from ?? ""));
    const to = hex(String(custom.to ?? ""));
    if ((custom.kind === "solid" || custom.kind === "gradient") && from && to) {
      look.custom_theme = {
        kind: custom.kind,
        from,
        to,
        angle: num(custom.angle) % 360,
        opacity: Math.max(20, Math.min(100, num(custom.opacity, 70))),
      };
    }
  }
  emit("appearance-changed", { ...look, custom_theme: { ...look.custom_theme } });
  persist();
}

function menuItems(rows: { id: string; label: string; icon: string; danger?: boolean }[]) {
  menuAnchor = currentCursor;
  ensure("menu");
  emit("menu-opened", rows.map((row) => ({ id: row.id, label: row.label, icon: row.icon, danger: !!row.danger })), "menu");
}
let currentCursor = { x: 0, y: 0 };

function systemName(target: string) {
  const names: Record<string, string> = {
    "ms-settings:batterysaver": "Battery settings",
    "ms-settings:": "Windows Settings",
    "ms-settings:network-wifi": "Wi-Fi settings",
    "ms-settings:network-airplanemode": "Airplane mode",
    "ms-settings:nightlight": "Night light",
    "ms-settings:privacy-location": "Location settings",
    snip: "the screen snip",
    lock: "the lock screen",
    "ms-settings:easeofaccess": "Accessibility settings",
    "ms-settings:bluetooth": "Bluetooth settings",
    "ms-settings:apps-volume": "Volume mixer",
    project: "Project",
  };
  return names[target] ?? "Windows Settings";
}

function validId(id: string) {
  return id.length <= 80 && id.split(".").length > 1 && id.split(".").every((part) => /^[a-z][a-z0-9-]*$/.test(part));
}
function validText(value: unknown, max: number) {
  return typeof value === "string" && value.trim().length > 0 && [...value].length <= max && ![...value].some((char) => char.charCodeAt(0) < 32);
}
function validUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("https://") || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.host && !url.username && !url.password;
  } catch {
    return false;
  }
}
function parseManifest(contents: string) {
  if (contents.length > 16_384) throw "Widget files must be 16 KiB or smaller.";
  let data: unknown;
  try {
    data = JSON.parse(contents);
  } catch (error) {
    throw `Invalid widget file. ${error}`;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw "Invalid widget file.";
  const body = data as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!["version", "id", "name", "description", "display", "link"].includes(key)) throw `Invalid widget file. unknown field ${key}`;
  }
  if (body.version !== 1) throw "Arcbar supports widget manifest version 1.";
  if (typeof body.id !== "string" || !validId(body.id)) throw "Use a widget ID like publisher.widget with lowercase letters, numbers, and hyphens.";
  if (!validText(body.name, 32) || !validText(body.description, 160)) throw "Provide a name up to 32 characters and a description up to 160.";
  if (body.link !== undefined && !validUrl(body.link)) throw "Widget links must use HTTPS without credentials.";
  const display = body.display;
  if (!display || typeof display !== "object" || Array.isArray(display)) throw "Invalid widget file.";
  const shown = display as Record<string, unknown>;
  if (shown.type === "text" && !validText(shown.value, 48)) throw "Provide widget text up to 48 characters.";
  if (shown.type === "json") {
    if (!validUrl(shown.url)) throw "Widget data URLs must use HTTPS without credentials.";
    if (!validText(shown.field, 80) || !validText(shown.sample, 48)) throw "Provide a JSON field up to 80 characters and a sample up to 48.";
    const refresh = num(shown.refreshSeconds);
    if (refresh < 15 || refresh > 3600) throw "Choose a refresh interval between 15 and 3600 seconds.";
  } else if (!["text", "clock", "battery", "cpu", "memory"].includes(String(shown.type))) {
    throw "Invalid widget file.";
  }
  return body;
}

function stats() {
  const t = Date.now() / 1000;
  const cpu = Math.max(4, Math.min(96, 28 + Math.sin(t / 2.8) * 16 + Math.sin(t / 0.55) * 7));
  return { cpu, mem: 62, mem_used_gb: 9.9, mem_total_gb: 16 };
}
function speed() {
  const t = Date.now() / 1000;
  return {
    down: Math.max(40_000, (1.1 + Math.sin(t / 1.3) * 0.75) * 1024 * 1024),
    up: Math.max(8_000, (0.18 + Math.sin(t / 1.7) * 0.1) * 1024 * 1024),
  };
}

async function handle(call: Call): Promise<unknown> {
  const { cmd } = call as Call & { cmd?: string };
  currentCursor = call.cursor;
  switch ((call as Call & { cmd: string }).cmd) {
    case "sim_blur": {
      const label = call.label;
      if (!windows[label]?.visible) return null;
      if (label === "menu" || FLYOUTS.includes(label)) {
        rememberClose(label, call.cursor);
        dismiss(label);
      }
      return null;
    }
    case "sim_rect": {
      const win = windows[call.label] ?? windows.bar;
      return { x: win.x * call.dpr, y: win.y * call.dpr };
    }
    case "sim_place": {
      const win = windows[call.label];
      if (!win) return null;
      win.x = Math.min(Math.max(0, num(call.args.x)), Math.max(0, viewport.w - win.w));
      win.y = Math.min(Math.max(0, num(call.args.y)), Math.max(0, viewport.h - win.h));
      if (call.label === "settings") settingsMoved = true;
      emitGeom(call.label);
      touch();
      return null;
    }
    case "sim_monitor":
      return {
        name: "Simulated display",
        scaleFactor: call.dpr,
        position: { x: 0, y: 0 },
        size: { width: viewport.w * call.dpr, height: viewport.h * call.dpr },
      };
    case "popup_ready":
      ready.add(call.label);
      flush(call.label);
      return null;
    case "get_edge":
      return prefs.edge;
    case "set_edge":
      prefs.edge = call.args.edge === "bottom" ? "bottom" : "top";
      layoutBar();
      emit("edge-changed", prefs.edge);
      emit("dock-changed", null);
      persist();
      return null;
    case "get_dock":
      return { edge: prefs.edge, hide_taskbar: prefs.hideTaskbar, size: prefs.barSize };
    case "get_side_gap":
      return prefs.sideGap;
    case "set_side_gap":
      prefs.sideGap = Math.min(0.3, Math.max(0, num(call.args.gap, prefs.sideGap)));
      layoutBar();
      if (flag(call.args.save)) persist();
      return null;
    case "set_bar_size":
      prefs.barSize = Math.min(104, Math.max(56, Math.round(num(call.args.size, prefs.barSize))));
      layoutBar();
      for (const label of SCALED) {
        const win = windows[label];
        if (!win.measured) continue;
        placePopup(label, win.anchor ?? call.cursor, win.measured.w * barZoom(), win.measured.h * barZoom(), barZoom());
        if (win.visible) show(label, false);
      }
      if (flag(call.args.save)) {
        emit("dock-changed", null);
        persist();
      }
      return null;
    case "set_hide_taskbar":
      prefs.hideTaskbar = flag(call.args.hide);
      layoutBar();
      emit("dock-changed", null);
      persist();
      return null;
    case "get_start_with_windows":
      return prefs.startWithWindows;
    case "set_start_with_windows":
      prefs.startWithWindows = flag(call.args.on);
      persist();
      return null;
    case "get_appearance":
      return { ...prefs.appearance, custom_theme: { ...prefs.appearance.custom_theme } };
    case "set_appearance":
      applyAppearance((call.args.patch ?? {}) as Record<string, unknown>);
      return null;
    case "set_own_toasts":
      prefs.appearance.own_toasts = flag(call.args.on);
      emit("appearance-changed", { ...prefs.appearance, custom_theme: { ...prefs.appearance.custom_theme } });
      persist();
      return null;
    case "get_custom_start_icon":
      return customIcon;
    case "set_custom_start_icon":
      customIcon = text(call.args.dataUrl) || null;
      emit("start-icon-changed", null);
      persist();
      return null;
    case "remove_custom_start_icon":
      customIcon = null;
      if (prefs.appearance.start_icon === "custom") prefs.appearance.start_icon = "classic";
      emit("start-icon-changed", null);
      emit("appearance-changed", { ...prefs.appearance, custom_theme: { ...prefs.appearance.custom_theme } });
      persist();
      return null;
    case "get_battery":
      return { percent: 76, charging: true, plugged: true };
    case "taskbar_items":
      return items();
    case "get_icon": {
      if (text(call.args.path) === "arcbar:settings") return icons.settings;
      return findApp(text(call.args.path))?.icon ?? null;
    }
    case "activate_app":
      activate(num(call.args.hwnd));
      return null;
    case "launch_app":
      launch(text(call.args.path));
      return null;
    case "place_pin": {
      const path = text(call.args.path);
      const list = prefs.pinned;
      const index = list.findIndex((item) => item.toLowerCase() === path.toLowerCase());
      if (index < 0) return null;
      list.splice(index, 1);
      const before = text(call.args.before);
      const at = before ? list.findIndex((item) => item.toLowerCase() === before.toLowerCase()) : -1;
      list.splice(at < 0 ? list.length : at, 0, path);
      emit("pinned-changed", null);
      persist();
      return null;
    }
    case "set_row":
      row = Array.isArray(call.args.keys) ? (call.args.keys as unknown[]).map((key) => String(key).toLowerCase()) : [];
      return null;
    case "open_start":
      startOpen = !startOpen;
      if (startOpen) for (const label of FLYOUTS) dismiss(label);
      touch();
      return null;
    case "show_menu":
      menuTarget = null;
      menuItems([
        { id: "settings", label: "Settings", icon: "settings" },
        { id: "taskmgr", label: "Task Manager", icon: "taskmgr" },
        { id: "", label: "", icon: "" },
        { id: "quit", label: "Quit Arcbar", icon: "quit", danger: true },
      ]);
      return null;
    case "app_menu": {
      const path = text(call.args.path);
      if (path === "arcbar:settings") {
        menuTarget = null;
        menuItems([{ id: "settings:close", label: "Close window", icon: "close", danger: true }]);
        return null;
      }
      const item = findApp(path);
      menuTarget = item ?? null;
      const windowsOpen = Array.isArray(call.args.windows) ? (call.args.windows as unknown[]).length : 0;
      const rows: { id: string; label: string; icon: string; danger?: boolean }[] = [];
      if (flag(call.args.pinnable)) {
        rows.push(flag(call.args.pinned)
          ? { id: "app:unpin", label: "Unpin from taskbar", icon: "unpin" }
          : { id: "app:pin", label: "Pin to taskbar", icon: "pin" });
        rows.push({ id: "app:new", label: "New window", icon: "new" });
      }
      if (windowsOpen) {
        if (rows.length) rows.push({ id: "", label: "", icon: "" });
        rows.push({ id: "app:close", label: windowsOpen > 1 ? "Close all windows" : "Close window", icon: "close", danger: true });
        if (item?.canEnd) rows.push({ id: "app:endtask", label: "End task", icon: "endtask", danger: true });
      }
      menuItems(rows);
      return null;
    }
    case "menu_action": {
      hide("menu");
      const id = text(call.args.id);
      if (id === "settings") openSettings();
      else if (id === "settings:close") hideSettings();
      else if (id === "taskmgr") {
        taskOpen = true;
        touch();
      } else if (id === "quit") {
        quitOpen = true;
        touch();
      } else if (id === "app:pin" && menuTarget && !prefs.pinned.some((path) => path.toLowerCase() === menuTarget!.path.toLowerCase())) {
        prefs.pinned.push(menuTarget.path);
        emit("pinned-changed", null);
        persist();
      } else if (id === "app:unpin" && menuTarget) {
        prefs.pinned = prefs.pinned.filter((path) => path.toLowerCase() !== menuTarget!.path.toLowerCase());
        emit("pinned-changed", null);
        persist();
      } else if (id === "app:new" && menuTarget) {
        menuTarget.windows.push(++hwnd);
        refreshApps();
      } else if (id === "app:close" && menuTarget) {
        menuTarget.windows = [];
        menuTarget.active = false;
        refreshApps();
      } else if (id === "app:endtask" && menuTarget?.canEnd) endTask(menuTarget);
      menuTarget = null;
      return null;
    }
    case "fit_menu": {
      const width = Math.min(360, Math.max(120, num(call.args.width, 200)));
      const height = Math.min(480, Math.max(40, num(call.args.height, 80)));
      windows.menu.measured = { w: width, h: height };
      placePopup("menu", menuAnchor, width, height, 1);
      show("menu");
      return null;
    }
    case "toggle_today":
      if (!prefs.appearance.own_panel) {
        setNotice("Windows would open the notification centre.");
        return null;
      }
      toggleFlyout("today", "today-opened", null, call.cursor);
      return null;
    case "toggle_quick":
      if (!prefs.appearance.own_quick) {
        setNotice("Windows would open Quick Settings.");
        return null;
      }
      toggleFlyout("quick", "quick-opened", null, call.cursor);
      return null;
    case "fit_today":
    case "fit_quick": {
      const label = cmd === "fit_today" ? "today" : "quick";
      const width = Math.min(520, Math.max(48, num(call.args.width, 340)));
      const height = Math.min(720, Math.max(40, num(call.args.height, 200)));
      windows[label].measured = { w: width, h: height };
      placePopup(label, windows[label].anchor ?? call.cursor, width, height, 1);
      if (flag(call.args.show) && opening === label) {
        opening = null;
        show(label);
      } else touch();
      return null;
    }
    case "toggle_widget_panel":
    case "fit_widget_panel":
    case "dismiss_widget_panel": {
      const panel = text(call.args.panel);
      if (panel !== "spotify" && panel !== "ai-limits" && panel !== "cleaner") return null;
      if (cmd === "dismiss_widget_panel") {
        dismiss(panel);
        return null;
      }
      if (cmd === "toggle_widget_panel") {
        const provider = text(call.args.provider) || null;
        toggleFlyout(panel, `${panel}-opened`, panel === "ai-limits" ? provider : null, call.cursor);
        return null;
      }
      const zoom = barZoom();
      const width = Math.min(520, Math.max(48, num(call.args.width, 320))) * zoom;
      const height = Math.min(720, Math.max(40, num(call.args.height, 180))) * zoom;
      windows[panel].measured = { w: width / zoom, h: height / zoom };
      placePopup(panel, windows[panel].anchor ?? call.cursor, width, height, zoom);
      if (flag(call.args.show) && opening === panel) {
        opening = null;
        show(panel);
      } else touch();
      return null;
    }
    case "get_notes":
      return notes.map((item) => ({ ...item }));
    case "open_note":
    case "open_toast": {
      dismiss("today");
      const item = catalog.find((app) => app.aumid === text(call.args.aumid));
      if (item) launch(item.path);
      return null;
    }
    case "quick_state":
      return { ...quick };
    case "set_volume":
      quick.volume = Math.max(0, Math.min(1, num(call.args.level, quick.volume ?? 0)));
      quick.muted = quick.volume === 0;
      return null;
    case "set_mute":
      quick.muted = flag(call.args.muted);
      return null;
    case "set_brightness":
      quick.brightness = Math.round(Math.max(0, Math.min(100, num(call.args.level, quick.brightness ?? 0))));
      return null;
    case "set_radio": {
      const kind = text(call.args.kind);
      const on = flag(call.args.on);
      if (kind === "wifi") {
        quick.wifi = on;
        joinNetwork(on ? networks[0].id : null);
        if (on) quick.flight = false;
      } else if (kind === "bluetooth") {
        quick.bluetooth = on;
        if (on) quick.flight = false;
      } else {
        quick.flight = on;
        quick.wifi = !on;
        quick.bluetooth = !on;
        joinNetwork(on ? null : networks[0].id);
      }
      return null;
    }
    case "sound_outputs":
      return outputs.map((item) => ({ ...item }));
    case "set_sound_output":
      for (const item of outputs) item.default = item.id === text(call.args.id);
      return null;
    case "sound_mixer":
      return mixer.map((item) => ({ ...item }));
    case "set_app_volume": {
      const row = mixer.find((item) => item.key === text(call.args.key));
      if (row) row.volume = Math.max(0, Math.min(1, num(call.args.level, row.volume)));
      return null;
    }
    case "set_app_mute": {
      const row = mixer.find((item) => item.key === text(call.args.key));
      if (row) row.muted = flag(call.args.muted);
      return null;
    }
    case "set_quick_toggle": {
      const kind = text(call.args.kind);
      if (kind === "night_light" || kind === "dark_mode" || kind === "stay_awake") quick[kind] = flag(call.args.on);
      return null;
    }
    case "wifi_networks":
      return { blocked: false, networks: quick.wifi ? networks.map((item) => ({ ...item })) : [] };
    case "wifi_connect": {
      const network = networks.find((item) => item.id === text(call.args.id));
      if (!network) throw "That network is out of range.";
      // The simulated password is anything of 8 characters or more.
      if (network.secured && !network.saved && text(call.args.password).length < 8) throw "Couldn't join. Check the password.";
      network.saved = true;
      joinNetwork(network.id);
      return null;
    }
    case "wifi_disconnect":
      joinNetwork(null);
      return null;
    case "bt_devices":
      return devices.map((item) => ({ ...item }));
    case "bt_connect": {
      const device = devices.find((item) => item.id === text(call.args.id));
      if (!device?.can_connect) return false;
      device.connected = flag(call.args.on);
      return device.connected;
    }
    case "get_tray_apps":
      return tray.map((item) => ({ ...item }));
    case "tray_open":
      launch(text(call.args.path));
      return null;
    case "tray_quit": {
      const path = text(call.args.path);
      tray = tray.filter((item) => item.path !== path);
      const item = findApp(path);
      if (item?.canEnd && item.windows.length) endTask(item);
      return null;
    }
    case "open_system":
      setNotice(`Windows would open ${systemName(text(call.args.target))}.`);
      return null;
    case "system_panel":
      setNotice(text(call.args.kind) === "quick" ? "Windows would open Quick Settings." : "Windows would open the notification centre.");
      return null;
    case "open_task_manager":
      taskOpen = true;
      touch();
      return null;
    case "open_spotify":
      setNotice("Spotify would come to the front.");
      return null;
    case "spotify_state":
      return nowPlaying();
    case "spotify_control": {
      const action = text(call.args.action);
      if (action === "toggle") playing = !playing;
      if (action === "next") track = (track + 1) % tracks.length;
      if (action === "prev") track = (track + tracks.length - 1) % tracks.length;
      persist();
      return null;
    }
    case "sys_stats":
      return stats();
    case "net_speed":
      return speed();
    case "cleaner_scan":
      cleanerSim = { ...cleanerReport(), checkedAt: Date.now(), roots: Array.isArray(call.args.roots) ? (call.args.roots as string[]) : [] };
      emit("cleaner-updated", null);
      return cleanerSim;
    case "cleaner_last":
      return cleanerReport();
    case "cleaner_clean": {
      const ids = new Set(Array.isArray(call.args.ids) ? (call.args.ids as string[]) : []);
      const before = cleanerReport();
      const freed = before.items.filter((i) => ids.has(i.id)).reduce((sum, i) => sum + i.bytes, 0);
      cleanerSim = { ...before, checkedAt: Date.now(), items: before.items.filter((i) => !ids.has(i.id)) };
      emit("cleaner-updated", null);
      return { freed, skipped: ids.size ? 3 : 0, report: cleanerSim };
    }
    case "cleaner_pick_folder":
      return "D:\\Projects";
    case "get_ai_limit": {
      const provider = text(call.args.provider);
      if (!limits.has(provider) || flag(call.args.refresh)) {
        const next = limitSnapshot(provider);
        if (flag(call.args.refresh) && limits.has(provider)) {
          next.windows = next.windows.map((item, index) => ({ ...item, usedPercent: Math.min(99, item.usedPercent + (index === 0 ? 1 : 0)) }));
        }
        limits.set(provider, next);
        emit("ai-limit-updated", provider);
      }
      return limits.get(provider);
    }
    case "get_widget_state":
      return widgetState();
    case "add_widget":
      addWidget(text(call.args.kind));
      publishWidgets();
      return null;
    case "remove_widget":
      removeWidget(text(call.args.kind));
      publishWidgets();
      return null;
    case "move_widget": {
      const kind = text(call.args.kind);
      const zone = text(call.args.zone) || "right";
      const from = prefs.widgets.findIndex((item) => item.kind === kind);
      if (from < 0) return null;
      const [moved] = prefs.widgets.splice(from, 1);
      moved.zone = (zone === "left" || zone === "center" || zone === "right" ? zone : "right");
      const before = text(call.args.before);
      const at = before ? prefs.widgets.findIndex((item) => item.kind === before) : -1;
      prefs.widgets.splice(at < 0 ? prefs.widgets.length : at, 0, moved);
      publishWidgets();
      return null;
    }
    case "install_widget": {
      const manifest = parseManifest(text(call.args.contents));
      const id = String(manifest.id);
      const index = prefs.installed.findIndex((item) => item.id === id);
      if (index >= 0) prefs.installed[index] = manifest;
      else prefs.installed.push(manifest);
      publishWidgets();
      return null;
    }
    case "uninstall_widget": {
      const id = text(call.args.id);
      if (!validId(id)) throw "Only installed widgets can be uninstalled.";
      prefs.installed = prefs.installed.filter((item) => item.id !== id);
      prefs.widgets = prefs.widgets.filter((item) => item.kind !== id);
      publishWidgets();
      return null;
    }
    case "wallpaper_info":
      return { key: wall ? "sim-desktop" : "", fit: "fill" };
    case "wallpaper_image":
      return wall || null;
    case "show_tip": {
      const seq = ++tipSeq;
      const local = (value: unknown) => (num(value) / call.dpr) * (call.scale || 1);
      tipAnchor = [windows.bar.x + local(call.args.left), windows.bar.x + local(call.args.right)];
      ensure("tip");
      emit("tip-show", { seq, text: text(call.args.text) }, "tip");
      return null;
    }
    case "fit_tip": {
      if (num(call.args.seq) !== tipSeq) return false;
      placeTip(Math.max(20, num(call.args.width, 80)), Math.max(16, num(call.args.height, 28)));
      show("tip", false);
      return true;
    }
    case "hide_tip":
      tipSeq++;
      cancel("tip");
      hide("tip");
      emit("tip-hide", null, "tip");
      return null;
    case "fit_toasts": {
      const height = num(call.args.height);
      if (height <= 0) {
        hide("toasts");
        return null;
      }
      placeToasts(num(call.args.width, 360), height);
      show("toasts", false);
      return null;
    }
    case "settings_ready":
      settingsReady = true;
      if (settingsWanted) show("settings");
      return null;
    case "open_settings_window":
      openSettings();
      return null;
    case "close_panel":
      if (text(call.args.label) === "settings") hideSettings();
      else hide(text(call.args.label));
      return null;
    case "minimize_panel":
      if (text(call.args.label) === "settings") {
        settingsMinimized = true;
        settingsWanted = true;
        settingsFront = false;
        hide("settings");
        refreshApps();
      }
      return null;
    default:
      return null;
  }
}

function onMessage(event: MessageEvent) {
  if (event.origin !== location.origin) return;
  const data = event.data;
  if (!data || data.source !== "arcbar-sim" || data.op !== "invoke") return;
  const source = event.source as Window | null;
  if (source && typeof data.label === "string") frames.set(data.label, source);
  const call: Call & { cmd: string } = {
    cmd: String(data.cmd),
    label: String(data.label ?? "bar"),
    args: (data.args ?? {}) as Record<string, unknown>,
    cursor: data.cursor ?? { x: 0, y: 0 },
    dpr: num(data.dpr, 1) || 1,
    scale: num(data.scale, 1) || 1,
  };
  void Promise.resolve()
    .then(() => handle(call))
    .then(
      (value) => source?.postMessage({ source: "arcbar-sim", op: "result", id: data.id, ok: true, value }, location.origin),
      (error) => source?.postMessage({
        source: "arcbar-sim",
        op: "result",
        id: data.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }, location.origin),
    );
}

if (typeof window !== "undefined") {
  restore();
  layoutBar();
  window.addEventListener("message", onMessage);
}

export function subscribe(fn: () => void) {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}

export function viewportSize(width: number, height: number) {
  if (viewport.w === width && viewport.h === height) return;
  viewport.w = width;
  viewport.h = height;
  layoutBar();
}

export function mountRest() {
  let changed = false;
  for (const label of LABELS) {
    if (!mount.has(label)) {
      mount.add(label);
      changed = true;
    }
  }
  if (changed) touch();
}

export function notify() {
  const item = note("MSEdge", "Microsoft Edge", icons.edge, "Sim notification", "Toasts stack here, then wait in Today.", 0);
  notes.unshift(item);
  if (notes.length > 8) notes.pop();
  emit("app-notified", { aumid: item.aumid, path: catalog[1].path });
  if (prefs.appearance.own_toasts) emit("toast", item, "toasts");
  else setNotice("Arcbar toasts are off. Turn them on in Settings → Dock.");
  persist();
}

export function greet() {
  if (greeted) return;
  greeted = true;
  notify();
}

export function attention() {
  const discord = catalog[3];
  if (!discord.windows.length) discord.windows = [++hwnd];
  discord.mentions = (discord.mentions ?? 0) + 1;
  emit("app-attention", discord.windows[0], "bar");
  refreshApps();
}

export function desktopClick() {
  if (startOpen) {
    startOpen = false;
    touch();
  }
}

export function openApp(path: string) {
  launch(path);
}

export function restoreSettings() {
  openSettings();
}

export function closeTask() {
  taskOpen = false;
  touch();
}
export function dismissQuit() {
  quitOpen = false;
  touch();
}

export function snapshot() {
  return {
    wallpaper: wall,
    mount: [...mount],
    windows: windows,
    edge: prefs.edge,
    hideTaskbar: prefs.hideTaskbar,
    barSize: prefs.barSize,
    startOpen,
    taskOpen,
    quitOpen,
    notice,
    settingsMinimized,
    apps: catalog.map((item) => ({ path: item.path, name: item.name, icon: item.icon })),
    cpu: Math.round(stats().cpu),
  };
}
